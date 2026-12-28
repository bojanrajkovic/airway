import { EventType } from "@airway/contract/derived/values";
import { PLD_SAMPLE_SECONDS } from "@airway/edf/airsense";
import {
  createRandom,
  DISCONNECTED_MASK_PRESSURE,
  type Segment,
  type SyntheticNight,
} from "./model.ts";

/** Describes one breath, with times in seconds from the segment's start and volume in litres. */
type Breath = { start: number; inhale: number; exhale: number; volume: number };

/** Contains BRP's two 25 Hz signals for one segment: flow in L/s and pressure in cmH2O. */
type BrpSignals = { flow: Float64Array; pressure: Float64Array };

const HZ = 25;
// Sets the share of a breath spent breathing in.
const INHALE = 0.4;
// A hypopnea shrinks breaths to this share of their volume.
const HYPOPNEA_VOLUME = 0.4;
// When a breath has room for less than this share of its length before a pause, the previous
// breath's exhale absorbs that time.
const SHORTEST_FIT = 0.25;
// Flow noise is uniform within this many L/s. That keeps flow during a pause under the pediatric
// step's 0.01 L/s threshold and under 5% of a child's breath. The noise is uniform because the
// generator picks one value per 25 Hz sample in its busiest loop, and a Gaussian value costs
// several times more.
const NOISE = 0.002;

type SecondsRange = { from: number; to: number };

const getSecondsInto = (segment: Segment, at: Temporal.Instant): number =>
  segment.start.until(at).total("seconds");

type PauseRanges = { pauses: SecondsRange[]; hypopneas: SecondsRange[] };

// Returns the pauses and hypopneas inside a segment, in seconds from the segment's start.
function getPauseRanges(
  segment: Segment,
  night: Pick<SyntheticNight, "events" | "pauses">,
): PauseRanges {
  const length = getSecondsInto(segment, segment.end);
  const isInside = ({ from, to }: SecondsRange): boolean => from >= 0 && to <= length;
  const toRange = ({ at, duration }: { at: Temporal.Instant; duration: number }): SecondsRange => {
    const from = getSecondsInto(segment, at);

    return { from, to: from + duration };
  };

  return {
    pauses: night.pauses
      .map(toRange)
      .filter(isInside)
      .sort((a, b) => a.from - b.from),
    hypopneas: night.events
      .filter((event) => event.type === EventType.Hypopnea)
      .map(toRange)
      .filter(isInside),
  };
}

/**
 * Returns the segment's breaths, sized from the 2 s breathing rate and tidal volume. Breaths end
 * at each pause and resume after it, so each pause in the flow lasts as long as the model's pause.
 */
export function generateBreaths(
  segment: Segment,
  night: Pick<SyntheticNight, "events" | "pauses">,
): Breath[] {
  const rate = segment.pldSeries["RespRate.2s"];
  const tidal = segment.pldSeries["TidVol.2s"];
  const length = getSecondsInto(segment, segment.end);
  const { pauses, hypopneas } = getPauseRanges(segment, night);
  const result: Breath[] = [];
  let time = 0;
  let volume = 0;

  while (time < length) {
    const index = Math.floor(time / PLD_SAMPLE_SECONDS);
    const pause = pauses.find(({ to }) => to > time);
    const nextStop = Math.min(pause?.from ?? length, length);
    const seconds = 60 / (rate[index] ?? 15);

    if (pause !== undefined && time >= pause.from) {
      time = pause.to;
      continue;
    }

    // During a stop the 2 s volume is 0; breaths around it keep the last real volume.
    volume = (tidal[index] ?? 0) > 0 ? (tidal[index] ?? 0) : volume;
    const room = nextStop - time;
    const previous = result.at(-1);

    if (room < SHORTEST_FIT * seconds && previous !== undefined) {
      previous.exhale += room;
      time = nextStop;
      continue;
    }

    const fitted = Math.min(seconds, room);
    const shrink = hypopneas.some(({ from, to }) => time >= from && time < to);
    // A breath shortened to fit before a pause moves less air, so its peak stays normal.
    const share = fitted / seconds;

    result.push({
      start: time,
      inhale: INHALE * fitted,
      exhale: (1 - INHALE) * fitted,
      volume: share * (shrink ? HYPOPNEA_VOLUME * volume : volume),
    });
    time += fitted;
  }

  return result;
}

/** Holds a breath's peak in-breath and out-breath flow, in L/s. */
type BreathPeaks = { in: number; out: number };

/**
 * Returns a breath's peak in-breath flow and peak out-breath flow, in L/s. Each half is a half sine
 * wave that moves the breath's volume. The area under a half sine of height h over t seconds is
 * 2ht/π, so each peak is π × volume / (2t).
 */
export const getBreathPeaks = ({ inhale, exhale, volume }: Breath): BreathPeaks => ({
  in: (Math.PI * volume) / (2 * inhale),
  out: (Math.PI * volume) / (2 * exhale),
});

/**
 * Renders a segment's 25 Hz flow and pressure. Each breath is a half sine wave in and a half
 * sine wave out, sized so the inhale moves the breath's volume. Pressure follows the 2 s
 * pressure, dropping to the EPR pressure while breathing out and to near 0 while the hose is off. The segment's seed makes the noise
 * the same every time. One hour of flow and pressure is about 1.4 MB, so the model doesn't
 * include them. The generator calls this function when it writes a file.
 */
export function renderBrp(
  segment: Segment,
  night: Pick<SyntheticNight, "events" | "pauses">,
): BrpSignals {
  const r = createRandom(segment.seed);
  const count = Math.round(getSecondsInto(segment, segment.end) * HZ);
  const flow = new Float64Array(count);
  const pressure = new Float64Array(count);
  const inhalePressure = segment.pldSeries["Press.2s"];
  const exhalePressure = segment.pldSeries["EprPress.2s"];

  for (let i = 0; i < count; i += 1) {
    flow[i] = r.uniform(-NOISE, NOISE);
    pressure[i] = inhalePressure[Math.floor(i / HZ / PLD_SAMPLE_SECONDS)] ?? 0;
  }

  for (const breath of generateBreaths(segment, night)) {
    const { start, inhale, exhale } = breath;
    const { in: inHeight, out: outHeight } = getBreathPeaks(breath);
    const last = Math.min(count, Math.ceil((start + inhale + exhale) * HZ));

    for (let i = Math.ceil(start * HZ); i < last; i += 1) {
      const t = i / HZ - start;
      const breathingIn = t < inhale;

      flow[i] =
        (flow[i] ?? 0) +
        (breathingIn
          ? inHeight * Math.sin((Math.PI * t) / inhale)
          : -outHeight * Math.sin((Math.PI * (t - inhale)) / exhale));

      if (!breathingIn) {
        pressure[i] = exhalePressure[Math.floor(i / HZ / PLD_SAMPLE_SECONDS)] ?? pressure[i] ?? 0;
      }
    }
  }

  for (const { at, duration, kind } of night.pauses) {
    if (kind === "disconnection") {
      const from = getSecondsInto(segment, at);

      // `fill` counts a negative index from the end of the array.
      pressure.fill(
        DISCONNECTED_MASK_PRESSURE,
        Math.max(0, from * HZ),
        Math.max(0, (from + duration) * HZ),
      );
    }
  }

  return { flow, pressure };
}
