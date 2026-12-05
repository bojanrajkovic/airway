import type { NightRange } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import { toExploreUrl } from "@airway/contract/query/link";
import {
  CalculationOp,
  DEFAULT_LIMIT,
  FilterCombination,
  type QuerySpec,
} from "@airway/contract/query/spec";
import { Granularity, type NightsMetric } from "@airway/contract/registry/define";
import { nights } from "@airway/contract/registry/nights";

const METRICS = new Map(
  nights.columns.flatMap((column) => ("combine" in column ? [[column.name, column] as const] : [])),
);

/** Returns the `nights` metric called `name`. Throws when `name` isn't a metric in the registry. */
export function nightsMetric(name: string): NightsMetric {
  const metric = METRICS.get(name);

  if (metric === undefined) {
    throw new Error(`${name} isn't a nights metric`);
  }

  return metric;
}

/**
 * Resolves to one therapy tile on the trends page. A `line` tile draws one line for the metric. A
 * `percentile` tile also draws the P95 that airway recomputes from `signal`'s 2 s samples, and
 * when `fitAxis` is true, the tile fits its y axis to the values.
 */
export type TherapyTile =
  | { kind: "line"; title: string; metric: NightsMetric }
  | {
      kind: "percentile";
      title: string;
      metric: NightsMetric;
      signal: PercentileSignal;
      fitAxis: boolean;
    };

/** Lists the therapy tiles in the order the trends page shows them. */
export const THERAPY_TILES: TherapyTile[] = [
  { kind: "line", title: "Usage", metric: nightsMetric("usage") },
  { kind: "line", title: "AHI", metric: nightsMetric("ahi") },
  {
    kind: "percentile",
    title: "Leak P95",
    metric: nightsMetric("leak_p95"),
    signal: PercentileSignal.Leak,
    fitAxis: false,
  },
  {
    kind: "percentile",
    title: "Pressure P95",
    metric: nightsMetric("mask_pressure_p95"),
    signal: PercentileSignal.MaskPressure,
    fitAxis: true,
  },
  {
    kind: "line",
    title: "Sessions per night",
    metric: nightsMetric("sessions"),
  },
  {
    kind: "line",
    title: "Longest unbroken stretch",
    metric: nightsMetric("longest_stretch"),
  },
];

/**
 * Returns the builder spec that a tile opens in the explorer. The spec calculates the mean of
 * `column` over the `nights` dataset, by night, across `range`. Each bucket contains one night, so
 * the mean equals that night's value.
 */
export function tileSpec(column: string, range: NightRange): QuerySpec {
  return {
    v: 1,
    dataset: "nights",
    nights: { from: range.from.toString(), to: range.to.toString() },
    calculations: [{ op: CalculationOp.Avg, column }],
    filters: [],
    filter_combination: FilterCombination.And,
    breakdowns: [],
    orders: [],
    havings: [],
    limit: DEFAULT_LIMIT,
    granularity: Granularity.Night,
  };
}

/** Returns the explorer link for `tileSpec(column, range)`. */
export function tileHref(column: string, range: NightRange): string {
  // The spec is far shorter than `LINK_LIMIT`, so `toExploreUrl` never returns an error here.
  return toExploreUrl(tileSpec(column, range)).unwrapOr("/explore");
}
