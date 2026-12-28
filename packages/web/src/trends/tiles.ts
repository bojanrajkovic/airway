import type { NightRange } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import { CalculationOp, DEFAULT_LIMIT, type QuerySpec } from "@airway/contract/query/spec";
import { Granularity, type NightsMetric } from "@airway/contract/registry/define";
import { nights } from "@airway/contract/registry/nights";

const METRICS = new Map(
  nights.columns.flatMap((column) => ("combine" in column ? [[column.name, column] as const] : [])),
);

/** Returns the `nights` metric called `name`. Throws when `name` isn't a metric in the registry. */
export function getNightsMetric(name: string): NightsMetric {
  const metric = METRICS.get(name);

  if (metric === undefined) {
    throw new Error(`${name} isn't a nights metric`);
  }

  return metric;
}

/**
 * Resolves to one therapy tile on the trends page. A `line` tile draws one line for the metric.
 * `adjusted` is airway's adjusted version of the metric, or null. When `adjusted` isn't null, the
 * tile also draws it as a dashed line. A `percentile` tile also draws the P95 that airway recomputes from
 * `signal`'s 2 s samples, and when `fitAxis` is true, the tile fits its y axis to the values.
 */
type TherapyTile =
  | { kind: "line"; title: string; metric: NightsMetric; adjusted: NightsMetric | null }
  | {
      kind: "percentile";
      title: string;
      metric: NightsMetric;
      signal: PercentileSignal;
      fitAxis: boolean;
    };

/** Lists the therapy tiles in the order the trends page shows them. */
export const THERAPY_TILES: TherapyTile[] = [
  { kind: "line", title: "Usage", metric: getNightsMetric("usage"), adjusted: null },
  {
    kind: "line",
    title: "AHI",
    metric: getNightsMetric("ahi"),
    adjusted: getNightsMetric("adjusted_ahi"),
  },
  {
    kind: "percentile",
    title: "Leak P95",
    metric: getNightsMetric("leak_p95"),
    signal: PercentileSignal.Leak,
    fitAxis: false,
  },
  {
    kind: "percentile",
    title: "Pressure P95",
    metric: getNightsMetric("mask_pressure_p95"),
    signal: PercentileSignal.MaskPressure,
    fitAxis: true,
  },
  {
    kind: "line",
    title: "Sessions per night",
    metric: getNightsMetric("sessions"),
    adjusted: null,
  },
  {
    kind: "line",
    title: "Longest unbroken stretch",
    metric: getNightsMetric("longest_stretch"),
    adjusted: null,
  },
];

/**
 * Returns the builder spec that a tile opens in the explorer. The spec calculates the mean of
 * `column` over the `nights` dataset, by night, across `range`. Each bucket contains one night, so
 * the mean equals that night's value.
 */
export function buildTileSpec(column: string, range: NightRange): QuerySpec {
  return {
    v: 2,
    dataset: "nights",
    nights: { from: range.from.toString(), to: range.to.toString() },
    calculations: [{ op: CalculationOp.Avg, column }],
    breakdowns: [],
    orders: [],
    havings: [],
    limit: DEFAULT_LIMIT,
    granularity: Granularity.Night,
  };
}
