import type { WaveformOverview } from "@airway/contract/api/waveform";
import { Adjustment, EventType } from "@airway/contract/derived/values";
import type { TimeRange } from "../../src/waveform/extent.ts";
import type { WaveformData, WaveformPiece } from "../../src/waveform/model.ts";

/** Returns the instant of a clock time, such as `03:12:00`, on 2030-01-08 in America/New_York. */
export const at = (time: string): Temporal.Instant =>
  Temporal.Instant.from(`2030-01-08T${time}-05:00`);

/** Returns the stretch between two clock times on 2030-01-08. */
export const stretch = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });

/**
 * Describes a synthetic night with two sessions. The second session's recording has a gap from
 * 03:50 to 03:58.
 */
export const OVERVIEW: WaveformOverview = {
  night: Temporal.PlainDate.from("2030-01-07"),
  sessions: [stretch("00:40:00", "02:30:00"), stretch("02:45:00", "06:50:00")],
  segments: [
    stretch("00:40:00", "02:30:00"),
    stretch("02:45:00", "03:50:00"),
    stretch("03:58:00", "06:50:00"),
  ],
  disconnections: [],
  events: [
    {
      ts: at("03:13:10"),
      type: EventType.ObstructiveApnea,
      duration: Temporal.Duration.from({ seconds: 14 }),
      outsideMaskOn: false,
      excludedBy: null,
    },
    {
      ts: at("03:15:30"),
      type: EventType.Hypopnea,
      duration: null,
      outsideMaskOn: false,
      excludedBy: null,
    },
  ],
};

/**
 * Describes the night in `OVERVIEW` with the hose disconnected from 03:13:00 to 03:13:40. The
 * adjusted AHI excludes the apnea inside that time.
 */
export const DISCONNECTED: WaveformOverview = {
  ...OVERVIEW,
  disconnections: [stretch("03:13:00", "03:13:40")],
  events: OVERVIEW.events.map((event) =>
    event.duration === null ? event : { ...event, excludedBy: Adjustment.HoseDisconnected },
  ),
};

const BREATH_MS = 4000;
const FLOW_STEP_MS = 40;
const SLOW_STEP_MS = 2000;
const round = (value: number): number => Math.round(value * 100) / 100;
/**
 * Returns a function that returns whether a time in epoch milliseconds is between the clock times
 * `from` and `to`.
 */
const between = (from: string, to: string): ((ms: number) => boolean) => {
  const [start, end] = [at(from).epochMilliseconds, at(to).epochMilliseconds];

  return (ms) => ms >= start && ms < end;
};

// Each returns whether a time is in the apnea in `OVERVIEW`, in the 26 s after the apnea, or in
// the hypopnea.
const inApnea = between("03:13:10", "03:13:24");
const afterApnea = between("03:13:24", "03:13:50");
const inHypopnea = between("03:15:30", "03:15:50");

// Flow stops during the apnea and shrinks during the hypopnea. Flow limitation rises after the
// apnea and during the hypopnea.
const flow = (ms: number): number => {
  const breath = 30 * Math.sin((2 * Math.PI * ms) / BREATH_MS);

  if (inApnea(ms)) {
    return round(breath * 0.05);
  }

  return round(inHypopnea(ms) ? breath * 0.4 : breath);
};

const pressure = (ms: number): number => round(10 + 0.1 * Math.sin((2 * Math.PI * ms) / BREATH_MS));
const leak = (ms: number): number => round(6 + 3 * Math.sin(ms / 60_000));
const flowLimitation = (ms: number): number => {
  if (afterApnea(ms)) {
    return 0.6;
  }

  return inHypopnea(ms) ? 0.8 : 0;
};

/**
 * Returns one piece per recording in `OVERVIEW` that overlaps `range`. Each recording has a sample
 * every `sampleMs` milliseconds, and `value` returns the sample at a time in epoch milliseconds.
 * Like the server, `pieces` returns the raw samples when a bucket has at most two of them, and
 * otherwise each bucket's lowest and highest values.
 */
function pieces(
  range: TimeRange,
  buckets: number,
  sampleMs: number,
  value: (ms: number) => number,
): WaveformPiece[] {
  const bucketMs = (range.to.epochMilliseconds - range.from.epochMilliseconds) / buckets;

  return OVERVIEW.segments.flatMap((segment): WaveformPiece[] => {
    const from = Math.max(range.from.epochMilliseconds, segment.from.epochMilliseconds);
    const to = Math.min(range.to.epochMilliseconds, segment.to.epochMilliseconds);

    if (from >= to) {
      return [];
    }

    const start = Temporal.Instant.fromEpochMilliseconds(from);
    const samples = Array.from({ length: Math.floor((to - from) / sampleMs) }, (_, index) =>
      value(from + index * sampleMs),
    );
    const perBucket = Math.floor(bucketMs / sampleMs);

    if (perBucket <= 2) {
      return [{ kind: "samples", start, step: sampleMs, values: samples }];
    }

    const groups = Array.from({ length: Math.ceil(samples.length / perBucket) }, (_, index) =>
      samples.slice(index * perBucket, (index + 1) * perBucket),
    );

    return [
      {
        kind: "range",
        start,
        step: perBucket * sampleMs,
        min: groups.map((group) => Math.min(...group)),
        max: groups.map((group) => Math.max(...group)),
      },
    ];
  });
}

/**
 * Returns synthetic signals for `range`, a stretch of the night in `overview`, as the server
 * returns them for `buckets` buckets. Flow and pressure have a sample every 40 ms, and leak and
 * flow limitation every 2 s. During a disconnection, leak is 120 L/min and pressure is 0.
 */
export function windowData(
  range: TimeRange,
  buckets = 1200,
  overview: WaveformOverview = OVERVIEW,
): WaveformData {
  const isOff = (ms: number): boolean =>
    overview.disconnections.some(
      ({ from, to }) => ms >= from.epochMilliseconds && ms < to.epochMilliseconds,
    );

  return {
    signals: {
      flow: { unit: "L/min", pieces: pieces(range, buckets, FLOW_STEP_MS, flow) },
      pressure: {
        unit: "cmH2O",
        pieces: pieces(range, buckets, FLOW_STEP_MS, (ms) => (isOff(ms) ? 0 : pressure(ms))),
      },
      leak: {
        unit: "L/min",
        pieces: pieces(range, buckets, SLOW_STEP_MS, (ms) => (isOff(ms) ? 120 : leak(ms))),
      },
      flow_limitation: { unit: "", pieces: pieces(range, buckets, SLOW_STEP_MS, flowLimitation) },
    },
    events: overview.events.filter(
      ({ ts }) =>
        Temporal.Instant.compare(ts, range.from) >= 0 && Temporal.Instant.compare(ts, range.to) < 0,
    ),
  };
}
