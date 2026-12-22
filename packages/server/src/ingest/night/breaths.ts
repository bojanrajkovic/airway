// Detects breaths in each night's 25 Hz flow and turns them into columns for the breaths table.
// The filter, thresholds, and detector come from a breath-detection prototype. In the prototype,
// they produced a breath rate that matched the machine's RespRate.
import { ResultAsync } from "neverthrow";
import { input, plan } from "simdkit/plan";
import { toInstant } from "@airway/contract/clock";
import { decimalsForStep } from "@airway/contract/registry/units";
import { AIRSENSE, FLOW, step } from "@airway/edf/airsense";
import type { EdfSignalHeader } from "@airway/edf/header";
import {
  ATTR_AIRWAY_INGEST_FILES,
  ATTR_AIRWAY_INGEST_ROWS,
  ATTR_AIRWAY_NIGHT,
} from "../../attributes.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import { fileError, type EdfFileError, type EdfFiles, type FileCheck } from "../files/edf.ts";
import { roundAll } from "./round.ts";
import type { PlannedNight } from "./segments.ts";

/** A crossing counts once flow passes this many L/s, in either direction. */
export const BREATH_THRESHOLD = 0.01;
/** Accepted onsets are at least this many samples (1.0 s at 25 Hz) apart. */
export const MIN_BREATH_SAMPLES = 25;
const SAMPLE_MS = 40;

// simdkit runs each plan's loop with SIMD instructions. Don't reorder either plan's steps. A
// different order rounds some values differently, and the tests compare `FlowFilter` bit for bit
// with a filter that computes one sample at a time.
//
// Recovers each sample's digital value from its physical value.
const TO_DIGITAL = plan()
  .load("f64")
  .sub("physicalMin")
  .mul("digitalRange")
  .div("physicalRange")
  .add("digitalMin")
  .round()
  .store();
// Averages five digital values and converts the average to L/s. `FlowFilter` passes the same
// array five times, each view starting one sample after the previous one, so element `i` of the
// five inputs is the window that starts at sample `i`.
const AVERAGE = plan()
  .load("f64")
  .add(input("second"))
  .add(input("third"))
  .add(input("fourth"))
  .add(input("fifth"))
  .div(5)
  .sub("digitalMin")
  .mul("physicalRange")
  .div("digitalRange")
  .add("physicalMin")
  .store();

/**
 * Smooths flow. `filter` writes into two arrays that the filter keeps between calls, because
 * allocating and zero-filling two arrays the size of a file's flow on every call costs more than the
 * arithmetic. Build one for each ingest worker. `filter` is synchronous, so only one call uses the
 * arrays at a time.
 */
export class FlowFilter {
  private digital = new Float64Array();
  private smoothed = new Float64Array();

  /**
   * Returns the flow smoothed with a centered 5-sample moving average. It averages the digital
   * values and converts the average back to L/s, as the prototype does, so threshold comparisons
   * match the prototype's. Near the ends, the window shrinks to the samples that exist. An average
   * that includes a missing sample (NaN) is NaN.
   *
   * The next call overwrites the returned array, so read it or copy it before then.
   */
  filter(flow: Float64Array, signal: EdfSignalHeader): Float64Array {
    const physicalMin = Number(signal.physicalMin);
    const physicalRange = Number(signal.physicalMax) - physicalMin;
    const digitalRange = signal.digitalMax - signal.digitalMin;
    const scale = { physicalMin, physicalRange, digitalRange, digitalMin: signal.digitalMin };
    const n = flow.length;

    if (this.digital.length < n) {
      this.digital = new Float64Array(n);
      this.smoothed = new Float64Array(n);
    }

    const digital = TO_DIGITAL.run(flow, scale, this.digital);
    const smoothed = this.smoothed.subarray(0, n);
    const toPhysical = (average: number): number =>
      ((average - signal.digitalMin) * physicalRange) / digitalRange + physicalMin;

    // Averages the window around sample `i`, clamped to the samples that exist.
    const atEnd = (i: number): number => {
      const lo = Math.max(0, i - 2);
      const hi = Math.min(n - 1, i + 2);
      let sum = 0;

      for (let j = lo; j <= hi; j += 1) {
        sum += digital[j] ?? 0;
      }

      return toPhysical(sum / (hi - lo + 1));
    };

    for (let i = 0; i < Math.min(2, n); i += 1) {
      smoothed[i] = atEnd(i);
    }

    // Only the first two and last two samples need a clamped window.
    if (n > 4) {
      AVERAGE.run(
        digital.subarray(0, n - 4),
        {
          ...scale,
          second: digital.subarray(1),
          third: digital.subarray(2),
          fourth: digital.subarray(3),
          fifth: digital.subarray(4),
        },
        smoothed.subarray(2, n - 2),
      );
    }

    for (let i = Math.max(2, n - 2); i < n; i += 1) {
      smoothed[i] = atEnd(i);
    }

    return smoothed;
  }
}

/** Holds the breaths in one stretch of smoothed flow, as columns. `start` and `duration` count samples. */
export type DetectedBreaths = {
  start: Int32Array;
  duration: Int32Array;
  /** Lists each breath's peak-to-trough flow, in L/s. */
  amplitude: Float64Array;
  /**
   * Lists each breath's inspiratory volume in litres. The volume is the integral of positive raw
   * flow from the onset to the out-breath's zero crossing.
   */
  inspiratoryVolume: Float64Array;
};

type State = "none" | "in" | "out";

/**
 * Finds the breaths in smoothed flow `f` and integrates the raw flow `raw` for each breath's
 * volume. An onset is the zero crossing where flow rises from below −0.01 L/s to above +0.01 L/s.
 * Skips an onset that comes less than 1.0 s after the previous accepted onset, so the earlier
 * breath continues through it. A breath ends where the next one starts. Drops the flow before the
 * first onset, and drops the last breath because it has no end. Smoothing stops noise from adding
 * zero crossings. The moving average also mixes the negative flow around each crossing into the
 * in-breath, so a volume integrated from smoothed flow comes out low.
 */
export function detectBreaths(f: Float64Array, raw: Float64Array): DetectedBreaths {
  const onsets: number[] = [];
  const outOnsets: number[] = [];
  let state: State = "none";
  let lastNonPositive = -1;
  let lastNonNegative = -1;
  // True from an accepted onset until pass 1 finds the zero crossing where that breath's
  // out-breath starts.
  let awaitingOut = false;

  // Pass 1: walk the flow once, tracking whether it last crossed +0.01 L/s (in) or −0.01 L/s (out).
  for (let i = 0; i < f.length; i += 1) {
    const value = f[i] ?? 0;

    // Track the latest sample at or below zero and the latest at or above zero. Pass 1 moves each
    // onset and out-breath start back from its threshold crossing to the zero crossing before it.
    if (value <= 0) {
      lastNonPositive = i;
    }

    if (value >= 0) {
      lastNonNegative = i;
    }

    if (value >= BREATH_THRESHOLD && state !== "in") {
      // Flow rose above +0.01 L/s. The zero crossing before the rise is an onset if flow fell below
      // −0.01 L/s earlier and the crossing is at least 1.0 s after the previous accepted onset. The
      // first condition skips a rise at the start of the file.
      const candidate = lastNonPositive + 1;
      const previous = onsets.at(-1);

      if (
        state === "out" &&
        (previous === undefined || candidate - previous >= MIN_BREATH_SAMPLES)
      ) {
        onsets.push(candidate);
        outOnsets.push(-1);
        awaitingOut = true;
      }

      state = "in";
    } else if (value <= -BREATH_THRESHOLD && state !== "out") {
      // Flow fell below −0.01 L/s. The zero crossing before the first fall after an accepted onset
      // starts that breath's out-breath. Pass 1 ignores later falls in the same breath, including
      // falls after a skipped onset.
      if (state === "in" && awaitingOut) {
        outOnsets[outOnsets.length - 1] = lastNonNegative + 1;
        awaitingOut = false;
      }

      state = "out";
    }
  }

  const count = Math.max(0, onsets.length - 1);
  const breaths: DetectedBreaths = {
    start: new Int32Array(onsets.slice(0, count)),
    duration: new Int32Array(count),
    amplitude: new Float64Array(count),
    inspiratoryVolume: new Float64Array(count),
  };

  // Pass 2: measure each breath, which runs from its onset up to the next breath's onset.
  for (let k = 0; k < count; k += 1) {
    const start = onsets[k] ?? 0;
    const end = onsets[k + 1] ?? start;
    const outStart = outOnsets[k] ?? start;

    // Amplitude is the highest flow minus the lowest flow anywhere in the breath.
    let max = f[start] ?? 0;
    let min = max;

    for (let i = start + 1; i < end; i += 1) {
      const value = f[i] ?? 0;
      max = Math.max(max, value);
      min = Math.min(min, value);
    }

    // Inspiratory volume is the trapezoid-rule integral of raw flow from the onset to the
    // out-breath's start, with a 40 ms step between samples. Negative flow counts as zero.
    let volume = 0;

    for (let i = start; i < outStart; i += 1) {
      volume +=
        ((Math.max(raw[i] ?? 0, 0) + Math.max(raw[i + 1] ?? 0, 0)) * (SAMPLE_MS / 1000)) / 2;
    }

    breaths.duration[k] = end - start;
    breaths.amplitude[k] = max - min;
    breaths.inspiratoryVolume[k] = volume;
  }

  return breaths;
}

/**
 * Resolves to one BRP file's breath rows in column-major form. A worker can transfer the arrays to
 * the main thread without copying them. Row `i` is element `i` of each array.
 */
export type BreathBlock = {
  segment: number;
  session: number;
  /** Lists each breath's start in milliseconds since the Unix epoch. */
  ts: Float64Array;
  /** Lists each breath's length in seconds, up to the next breath's start. */
  duration: Float64Array;
  /** Lists each breath's peak-to-trough flow in L/s, rounded to the flow signal's decimals. */
  amplitude: Float64Array;
  /** Lists each breath's inspired volume in litres, rounded to the flow signal's decimals. */
  inspiratory_volume: Float64Array;
};

/** Resolves to a night's breath blocks and the checksum checks of the BRP files they came from. */
export type BreathBlocks = { blocks: BreathBlock[]; checks: FileCheck[] };

/**
 * Returns the breaths in one BRP file's flow as columns, with sample 0 at `start`. Smooths the flow
 * with `flowFilter`. Rounds amplitude and volume to the decimals of the flow signal's step.
 */
export function toBreaths(
  flowFilter: FlowFilter,
  flow: Float64Array,
  signal: EdfSignalHeader,
  start: Temporal.Instant,
): Pick<BreathBlock, "ts" | "duration" | "amplitude" | "inspiratory_volume"> {
  const detected = detectBreaths(flowFilter.filter(flow, signal), flow);
  const decimals = decimalsForStep(step(signal));
  const first = start.epochMilliseconds;
  const samplesPerSecond = 1000 / SAMPLE_MS;

  return {
    ts: Float64Array.from(detected.start, (s) => first + s * SAMPLE_MS),
    duration: Float64Array.from(detected.duration, (d) => d / samplesPerSecond),
    amplitude: roundAll(detected.amplitude, decimals),
    inspiratory_volume: roundAll(detected.inspiratoryVolume, decimals),
  };
}

/** Detects the breaths in a night's BRP files. */
export class BreathReader {
  private readonly flowFilter = new FlowFilter();

  constructor(private readonly edf: Pick<EdfFiles, "read">) {}

  /**
   * Detects the breaths in each segment's BRP file and returns one `BreathBlock` per file, with
   * each file's checksum checks. Detection never crosses a file boundary. Converts each header's
   * device-clock start time to an instant in `zone`. The method's span records the night, the
   * number of BRP files, and the number of breaths.
   */
  @Traced()
  read({ night, zone, segments }: PlannedNight): ResultAsync<BreathBlocks, EdfFileError> {
    const span = currentSpan();

    span.setAttributes({
      [ATTR_AIRWAY_NIGHT]: night.toString(),
      [ATTR_AIRWAY_INGEST_FILES]: segments.length,
    });

    return ResultAsync.combine(
      segments.map(({ segment, session, brp }) =>
        ResultAsync.fromPromise(
          this.edf.read(brp.path, AIRSENSE.brp, ["Flow.40ms"]),
          fileError,
        ).map(({ file, check }) => {
          const signal = file.signals.find(({ label }) => label === "Flow.40ms");
          const block: BreathBlock = {
            segment,
            session,
            ...toBreaths(
              this.flowFilter,
              file.samples["Flow.40ms"],
              signal ?? FLOW,
              toInstant(file.header.start, zone),
            ),
          };

          return { block, check };
        }),
      ),
    ).map((read) => {
      const blocks = read.map(({ block }) => block);

      span.setAttribute(
        ATTR_AIRWAY_INGEST_ROWS,
        blocks.reduce((sum, { ts }) => sum + ts.length, 0),
      );

      return { blocks, checks: read.map(({ check }) => check) };
    });
  }
}
