import type { QueryResult } from "@airway/contract/api/query";
import {
  STEP_GRANULARITIES,
  type RangeSummary,
  type SummaryRange,
  type SummaryStep,
} from "@airway/contract/api/summary";
import { getBucketStart } from "../../src/charts/markers.ts";

/**
 * Resolves to the count of events in one hour of night, summed over the nights of one bucket.
 * `start` is the bucket's first night.
 */
export type HourCount = [start: string, hour: number, count: number];

/**
 * Returns a synthetic result of the `buildHeatmapSpec` query over `range`, in the shape that
 * `query.tile` returns: one group per hour that has events, and a series row for each `HourCount`.
 */
export function heatmapResult(range: SummaryRange, counts: HourCount[]): QueryResult {
  const hours = [...new Set(counts.map(([, hour]) => hour))];

  return {
    columns: [
      { key: "b0", label: "hour_of_night", kind: "integer" },
      { key: "c0", label: "COUNT", kind: "integer" },
    ],
    nights: { from: range.from, to: range.to },
    groups: hours.map((hour, index) => ({ rank: index + 1, breakdowns: [hour], totals: [0] })),
    totals: [counts.reduce((sum, [, , count]) => sum + count, 0)],
    series: {
      granularity: STEP_GRANULARITIES[range.step],
      rows: counts.map(([start, hour, count]) => ({
        bucket: Temporal.PlainDate.from(start),
        group: hours.indexOf(hour) + 1,
        values: [count],
      })),
    },
    truncated: false,
  };
}

/** Sums the nightly counts for each hour in each `step` bucket. */
export function groupCounts(step: SummaryStep, counts: HourCount[]): HourCount[] {
  const totals = new Map<string, HourCount>();

  for (const [night, hour, count] of counts) {
    const start = getBucketStart(Temporal.PlainDate.from(night), step).toString();
    const key = `${start} ${String(hour)}`;

    totals.set(key, [start, hour, (totals.get(key)?.[2] ?? 0) + count]);
  }

  return [...totals.values()];
}

/**
 * Returns `summary` after subtracting the nights in `missing` from the `detailedNights` counts of
 * their buckets.
 */
export function withoutDetails(summary: RangeSummary, missing: Temporal.PlainDate[]): RangeSummary {
  const starts = missing.map((night) => getBucketStart(night, summary.step).toString());

  return {
    ...summary,
    buckets: summary.buckets.map((bucket) => ({
      ...bucket,
      detailedNights: Math.max(
        0,
        bucket.detailedNights - starts.filter((start) => start === bucket.start.toString()).length,
      ),
    })),
  };
}
