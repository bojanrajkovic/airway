import type { QueryResult } from "@airway/contract/api/query";
import type { NightRange } from "@airway/contract/api/summary";
import { Granularity } from "@airway/contract/registry/define";

/** Resolves to one night's count of events in one hour of night. */
export type HourCount = [night: string, hour: number, count: number];

/**
 * Returns a synthetic result of the `buildHeatmapSpec` query over `range`, in the shape that
 * `query.tile` returns: one group per hour that has events, and a series row for each `HourCount`.
 */
export function heatmapResult(range: NightRange, counts: HourCount[]): QueryResult {
  const hours = [...new Set(counts.map(([, hour]) => hour))];

  return {
    columns: [
      { key: "b0", label: "hour_of_night", kind: "integer" },
      { key: "c0", label: "COUNT", kind: "integer" },
    ],
    nights: range,
    groups: hours.map((hour, index) => ({ rank: index + 1, breakdowns: [hour], totals: [0] })),
    totals: [counts.reduce((sum, [, , count]) => sum + count, 0)],
    series: {
      granularity: Granularity.Night,
      rows: counts.map(([night, hour, count]) => ({
        bucket: Temporal.PlainDate.from(night),
        group: hours.indexOf(hour) + 1,
        values: [count],
      })),
    },
    truncated: false,
  };
}
