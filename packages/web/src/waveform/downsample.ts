// Reduces one file's samples to the points that the waveform viewer plots. docs/waveforms.md
// describes the buckets.
import type { SignalView } from "@airway/edf/signals";
import type { TimeRange } from "./extent.ts";
import type { WaveformPiece } from "./model.ts";

/** Describes when a file's samples were recorded: the first sample's instant and the spacing. */
export type SampleClock = {
  start: Temporal.Instant;
  /** `step` is the time between two samples, in milliseconds. */
  step: number;
};

/** Holds one file's samples of one signal, from the file's first sample to its last. */
export type Run = SampleClock & { samples: SignalView };

/** Describes the stretch of time to plot and the number of buckets to split it into. */
export type Buckets = TimeRange & { buckets: number };

// Describes the samples that a window needs from one file. `from` and `to` are positions in the
// file, `to` is exclusive, and a bucket holds `perBucket` samples. A `perBucket` of 1 means the
// window plots raw samples.
type SampleSpan = { from: number; to: number; perBucket: number };

// Returns the samples that `window` needs from a file with the given clock. When a bucket would
// hold more than two samples, the span widens to whole buckets, counted from the file's first
// sample. Two windows at the same zoom then share their bucket edges. `to` can be past the end of
// the file. The span is empty (`from >= to`) when the window ends before the file starts.
function getSampleSpan({ from, to, buckets }: Buckets, { start, step }: SampleClock): SampleSpan {
  const getPosition = (instant: Temporal.Instant): number =>
    Math.max(0, Math.ceil((instant.epochMilliseconds - start.epochMilliseconds) / step));
  const samples = (to.epochMilliseconds - from.epochMilliseconds) / step;
  const perBucket = samples / buckets <= 2 ? 1 : Math.ceil(samples / buckets);

  return {
    from: Math.floor(getPosition(from) / perBucket) * perBucket,
    to: Math.ceil(getPosition(to) / perBucket) * perBucket,
    perBucket,
  };
}

/**
 * Returns the part of `run` that `window` plots, or undefined when none of the run's samples are
 * in the window's span. A value that the file marks as out of range is NaN. A bucket's `min` and
 * `max` ignore NaN samples. Both are NaN when every sample in the bucket is NaN.
 */
export function downsample(run: Run, window: Buckets): WaveformPiece | undefined {
  const { from, perBucket, ...span } = getSampleSpan(window, run);
  const to = Math.min(span.to, run.samples.length);

  if (from >= to) {
    return undefined;
  }

  const start = run.start.add({ milliseconds: from * run.step });

  // `from` is on a bucket edge, so every bucket but the file's last holds `perBucket` samples.
  return perBucket === 1
    ? { kind: "samples", start, step: run.step, values: run.samples.readValues(from, to) }
    : {
        kind: "range",
        start,
        step: perBucket * run.step,
        ...run.samples.readExtents(from, to, perBucket),
      };
}
