import type { RangeSummary } from "@airway/contract/api/summary";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { NightsMetric } from "@airway/contract/registry/define";
import type { Marker } from "../charts/markers.ts";
import {
  bucketValues,
  chartValues,
  combineLabel,
  measure,
  measureParts,
  nightAxis,
  nightsUnit,
  tileDescription,
} from "./series.ts";
import { Tile } from "./Tile.tsx";

/**
 * Resolves to a line tile's inputs.
 *
 * - `title` is the tile's title.
 * - `metric` is the metric from the `nights` registry.
 * - `summary` is the range summary to draw.
 * - `spec` is the builder spec that the tile opens in the explorer.
 * - `markers` are the settings changes and notes to draw on the night axis.
 */
export type LineTileProps = {
  title: string;
  metric: NightsMetric;
  summary: RangeSummary;
  spec: QuerySpec;
  markers: Marker[];
};

/**
 * Renders a tile that draws a nightly metric as one line, with one point per bucket. The metric's
 * unit, rounding, and combining rule come from the registry. The line breaks at each bucket
 * without summarized nights.
 */
export function LineTile({
  title,
  metric,
  summary,
  spec,
  markers,
}: LineTileProps): React.JSX.Element {
  const unit = nightsUnit(metric, summary.step);
  const values = bucketValues(summary, (bucket) => bucket.values[metric.name] ?? null);
  const description = tileDescription(title, summary, values, {
    format: (value) => measure(value, unit),
    markers,
  });
  const line = chartValues(values, unit);

  return (
    <Tile
      description={description}
      fitAxis={false}
      spec={spec}
      latest={measureParts(values.at(-1) ?? null, unit)}
      legend={[]}
      rule={combineLabel(metric, summary.step)}
      sample={null}
      series={[{ type: "line", name: title, connectNulls: false, ...line }]}
      title={title}
      x={nightAxis(summary, markers)}
    />
  );
}
