// Reduces one file's samples to the points that the waveform viewer plots. docs/waveforms.md
// describes the buckets.
import type { WaveformPiece, WaveformWindow } from "@airway/contract/api/waveform";

/** Describes when a file's samples were recorded: the first sample's instant and the spacing. */
export type SampleClock = {
  start: Temporal.Instant;
  /** `step` is the time between two samples, in milliseconds. */
  step: number;
};

/** Holds the samples that were read from one file for one signal. */
export type Run = SampleClock & {
  /** `first` is the position of `values[0]` in the file, counted from the file's first sample. */
  first: number;
  values: Float64Array;
};

/** Describes the stretch of time to plot and the number of buckets to split it into. */
export type Buckets = Pick<WaveformWindow, "from" | "to" | "buckets">;

/**
 * Describes the samples that a window needs from one file. `from` and `to` are positions in the
 * file, `to` is exclusive, and a bucket holds `perBucket` samples. A `perBucket` of 1 means the
 * window plots raw samples.
 */
export type SampleSpan = { from: number; to: number; perBucket: number };

/**
 * Returns the samples that `window` needs from a file with the given clock. When a bucket would
 * hold more than two samples, the span widens to whole buckets, counted from the file's first
 * sample. Two windows at the same zoom then share their bucket edges. `to` can be past the end of
 * the file. The span is empty (`from >= to`) when the window ends before the file starts.
 */
export function sampleSpan(
  { from, to, buckets }: Buckets,
  { start, step }: SampleClock,
): SampleSpan {
  const position = (instant: Temporal.Instant): number =>
    Math.max(0, Math.ceil((instant.epochMilliseconds - start.epochMilliseconds) / step));
  const samples = (to.epochMilliseconds - from.epochMilliseconds) / step;
  const perBucket = samples / buckets <= 2 ? 1 : Math.ceil(samples / buckets);

  return {
    from: Math.floor(position(from) / perBucket) * perBucket,
    to: Math.ceil(position(to) / perBucket) * perBucket,
    perBucket,
  };
}

// Returns the lowest and highest value in `values`, ignoring NaN.
function extent(values: Float64Array): [min: number, max: number] {
  let min = Number.NaN;
  let max = Number.NaN;

  for (const value of values) {
    if (!Number.isNaN(value)) {
      min = Number.isNaN(min) ? value : Math.min(min, value);
      max = Number.isNaN(max) ? value : Math.max(max, value);
    }
  }

  return [min, max];
}

/**
 * Returns the part of `run` that `window` plots, or undefined when none of the run's samples are
 * in the window's span. A value that the file marks as out of range is NaN. A bucket's `min` and
 * `max` ignore NaN samples. Both are NaN when every sample in the bucket is NaN.
 */
export function downsample(run: Run, window: Buckets): WaveformPiece | undefined {
  const { perBucket, ...span } = sampleSpan(window, run);
  const from = Math.max(span.from, run.first);
  const to = Math.min(span.to, run.first + run.values.length);

  if (from >= to) {
    return undefined;
  }

  const at = (position: number): Temporal.Instant =>
    run.start.add({ milliseconds: position * run.step });
  const values = run.values.subarray(from - run.first, to - run.first);

  if (perBucket === 1) {
    return { kind: "samples", start: at(from), step: run.step, values: [...values] };
  }

  // `from` is on a bucket edge unless the run starts inside a bucket.
  const firstEdge = Math.floor(from / perBucket) * perBucket;
  const min: number[] = [];
  const max: number[] = [];

  for (let edge = firstEdge; edge < to; edge += perBucket) {
    const [low, high] = extent(values.subarray(Math.max(edge - from, 0), edge + perBucket - from));

    min.push(low);
    max.push(high);
  }

  return { kind: "range", start: at(firstEdge), step: perBucket * run.step, min, max };
}
