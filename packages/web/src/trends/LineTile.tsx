import type { RangeSummary } from "@airway/contract/api/summary";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { NightsMetric } from "@airway/contract/registry/define";
import type { Series } from "../charts/Chart.tsx";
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

const MACHINE = "machine";
const ADJUSTED = "adjusted";

/**
 * Resolves to a line tile's inputs.
 *
 * - `title` is the tile's title.
 * - `metric` is the metric from the `nights` registry.
 * - `adjusted` is airway's adjusted version of the metric, or null for a metric without one.
 * - `summary` is the range summary to draw.
 * - `spec` is the builder spec that the tile opens in the explorer.
 * - `markers` are the settings changes and notes to draw on the night axis.
 */
type LineTileProps = {
  title: string;
  metric: NightsMetric;
  adjusted: NightsMetric | null;
  summary: RangeSummary;
  spec: QuerySpec;
  markers: Marker[];
};

/**
 * Renders a tile that draws a nightly metric as one line, with one point per bucket. The metric's
 * unit, rounding, and combining rule come from the registry. The line breaks at each bucket
 * without summarized nights. When `adjusted` isn't null, the tile also has a legend and a dashed
 * line for the adjusted values, and it shows the latest adjusted value beside the metric's latest
 * value.
 */
export function LineTile({
  title,
  metric,
  adjusted,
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
  const adjustedValues =
    adjusted === null
      ? null
      : getBucketValues(summary, (bucket) => bucket.values[adjusted.name] ?? null);
  const buildLine = (name: string, data: (number | null)[]): Series => ({
    type: "line",
    name,
    connectNulls: false,
    ...toChartValues(data, unit),
  });

  return (
    <Tile
      fitAxis={false}
      spec={spec}
      latest={formatMeasureParts(values.at(-1) ?? null, unit)}
      rule={getCombineLabel(metric, summary.step)}
      {...(adjustedValues === null
        ? { description, legend: [], sample: null, series: [buildLine(title, values)] }
        : {
            description: `${description} A dashed line shows the adjusted values.`,
            legend: [
              { label: MACHINE, dashed: false },
              { label: ADJUSTED, dashed: true },
            ],
            sample: formatMeasureParts(adjustedValues.at(-1) ?? null, unit).value,
            series: [buildLine(MACHINE, values), buildLine(ADJUSTED, adjustedValues)],
          })}
      title={title}
      x={buildNightAxis(summary, markers)}
    />
  );
}
