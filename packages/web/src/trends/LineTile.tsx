import type { RangeSummary } from "@airway/contract/api/summary";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { NightsMetric } from "@airway/contract/registry/define";
import type { Marker } from "../charts/markers.ts";
import {
  getBucketValues,
  toChartValues,
  getCombineLabel,
  formatMeasureText,
  formatMeasureParts,
  buildNightAxis,
  getNightsUnit,
  describeTile,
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
type LineTileProps = {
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
  const unit = getNightsUnit(metric, summary.step);
  const values = getBucketValues(summary, (bucket) => bucket.values[metric.name] ?? null);
  const description = describeTile(title, summary, values, {
    format: (value) => formatMeasureText(value, unit),
    markers,
  });
  const line = toChartValues(values, unit);

  return (
    <Tile
      description={description}
      fitAxis={false}
      spec={spec}
      latest={formatMeasureParts(values.at(-1) ?? null, unit)}
      legend={[]}
      rule={getCombineLabel(metric, summary.step)}
      sample={null}
      series={[{ type: "line", name: title, connectNulls: false, ...line }]}
      title={title}
      x={buildNightAxis(summary, markers)}
    />
  );
}
