import {
  SummaryStep,
  buildTrendsLink,
  type RangeSummary,
  type SummaryBucket,
  type SummaryRange,
} from "@airway/contract/api/summary";
import type { NightsMetric } from "@airway/contract/registry/define";
import { nights } from "@airway/contract/registry/nights";
import { getBucketStart } from "../../src/charts/markers.ts";

/**
 * Resolves to one synthetic bucket's values and sample percentiles, or null for a bucket with no
 * summarized nights.
 */
type BucketFill = Pick<SummaryBucket, "values" | "samplePercentiles"> | null;

const STEP_LENGTH = {
  [SummaryStep.Night]: { days: 1 },
  [SummaryStep.Week]: { weeks: 1 },
  [SummaryStep.Month]: { months: 1 },
} as const;

const later = (a: Temporal.PlainDate, b: Temporal.PlainDate): Temporal.PlainDate =>
  Temporal.PlainDate.compare(a, b) > 0 ? a : b;
const earlier = (a: Temporal.PlainDate, b: Temporal.PlainDate): Temporal.PlainDate =>
  Temporal.PlainDate.compare(a, b) < 0 ? a : b;

/**
 * Returns a synthetic `RangeSummary` with a bucket for every step in `range`, in the shape that
 * `summary.range` returns. `rangeSummary` calls `fill` with each bucket's start date and index, and
 * `fill` returns that bucket's values. When `fill` returns null, the bucket's `usedNights`,
 * `summarizedNights`, and `detailedNights` are 0.
 */
export function rangeSummary(
  range: SummaryRange,
  fill: (start: Temporal.PlainDate, index: number) => BucketFill,
): RangeSummary {
  const buckets: SummaryBucket[] = [];
  const length = STEP_LENGTH[range.step];

  for (
    let start = getBucketStart(range.from, range.step);
    Temporal.PlainDate.compare(start, range.to) <= 0;
    start = start.add(length)
  ) {
    const first = later(start, range.from);
    const last = earlier(start.add(length).subtract({ days: 1 }), range.to);
    const nights = first.until(last).days + 1;
    const filled = fill(start, buckets.length);

    buckets.push({
      start,
      nights,
      usedNights: filled === null ? 0 : nights,
      summarizedNights: filled === null ? 0 : nights,
      detailedNights: filled === null ? 0 : nights,
      values: filled?.values ?? {},
      samplePercentiles: filled?.samplePercentiles ?? null,
    });
  }

  return { ...range, buckets, link: `https://airway.example${buildTrendsLink(range)}` };
}

/**
 * Returns the `nights` metric called `name`. Throws when `name` isn't a metric in the `nights`
 * registry.
 */
export function nightsMetric(name: string): NightsMetric {
  const column = nights.columns.find((candidate) => candidate.name === name);

  if (column === undefined || !("combine" in column)) {
    throw new Error(`${name} isn't a nights metric`);
  }

  return column;
}

// Returns a synthetic value on a sine wave around `base`, with amplitude `swing`.
const wave = (index: number, base: number, swing: number, phase: number): number =>
  Math.round((base + swing * Math.sin(index / 2 + phase)) * 100) / 100;

/**
 * Returns a `fill` for `step` that generates synthetic therapy values in display units:
 *
 * - usage and the longest stretch, in minutes
 * - AHI, and an adjusted AHI that's lower in every fourth bucket
 * - sessions, rounded to a whole number for night buckets
 * - the leak and mask-pressure P95s, plus sample percentiles for week and month buckets
 */
export function therapyFill(
  step: SummaryStep,
): (start: Temporal.PlainDate, index: number) => BucketFill {
  const nightly = step === SummaryStep.Night;

  return (_, index) => {
    const leak = wave(index, 12, 3, 1);
    const pressure = wave(index, 10, 0.6, 2);
    const sessions = wave(index, 1.6, 0.6, 3);
    const ahi = wave(index, 2.4, 0.8, 0.5);

    return {
      values: {
        usage: wave(index, 420, 50, 0),
        ahi,
        adjusted_ahi: index % 4 === 1 ? ahi * 0.7 : ahi,
        sessions: nightly ? Math.round(sessions) : sessions,
        longest_stretch: wave(index, 260, 45, 1.5),
        leak_p95: leak,
        mask_pressure_p95: pressure,
      },
      samplePercentiles: nightly
        ? null
        : {
            leak: { p50: leak - 4, p95: leak + 2 },
            mask_pressure: { p50: pressure - 1, p95: pressure + 0.4 },
          },
    };
  };
}
