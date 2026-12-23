import type { RangeSummary } from "@airway/contract/api/summary";
import type { PercentileSignal } from "@airway/contract/derived/values";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { NightsMetric } from "@airway/contract/registry/define";
import type { Series } from "../charts/Chart.tsx";
import type { Marker } from "../charts/markers.ts";
import {
  getCombineLabel,
  formatMeasureText,
  formatMeasureParts,
  buildNightAxis,
  getNightsUnit,
  buildPercentileLines,
  describeTile,
} from "./series.ts";
import { Tile } from "./Tile.tsx";

const MACHINE = "machine";
const SAMPLES = "recomputed from 2 s samples";

/**
 * Resolves to a percentile tile's inputs.
 *
 * - `title` is the tile's title.
 * - `metric` is the machine's P95 from the `nights` registry, such as `leak_p95`.
 * - `signal` is the sample signal that airway recomputes the dashed line's P95 from, such as `leak`.
 * - `summary` is the range summary to draw.
 * - `spec` is the builder spec that the tile opens in the explorer.
 * - `markers` are the settings changes and notes to draw on the night axis.
 * - Set `fitAxis` for a metric that changes by a small fraction of its value, such as pressure.
 *   The y axis then covers only the chart's values. Without `fitAxis`, the axis starts at 0, and
 *   changes of a few tenths around 10 cmH₂O would look like a flat line.
 */
type PercentileTileProps = {
  title: string;
  metric: NightsMetric;
  signal: PercentileSignal;
  summary: RangeSummary;
  spec: QuerySpec;
  markers: Marker[];
  fitAxis: boolean;
};

/**
 * Renders a tile for a machine percentile, such as leak P95. At the night step it draws the
 * machine's nightly value. At the week and month steps it draws the median of the nightly values,
 * and a dashed line for the P95 that airway recomputes from the bucket's 2 s samples. The legend
 * labels each line.
 */
export function PercentileTile({
  title,
  metric,
  signal,
  summary,
  spec,
  markers,
  fitAxis,
}: PercentileTileProps): React.JSX.Element {
  const unit = getNightsUnit(metric, summary.step);
  const { machine, samples } = buildPercentileLines(summary, metric, signal);
  const description = describeTile(title, summary, machine, {
    format: (value) => formatMeasureText(value, unit),
    markers,
  });
  const buildLine = (name: string, data: (number | null)[]): Series => ({
    type: "line",
    name,
    unit,
    connectNulls: false,
    data,
  });

  return (
    <Tile
      fitAxis={fitAxis}
      spec={spec}
      latest={formatMeasureParts(machine.at(-1) ?? null, unit)}
      rule={getCombineLabel(metric, summary.step)}
      {...(samples === null
        ? {
            description,
            legend: [{ label: MACHINE, dashed: false }],
            sample: null,
            series: [buildLine(MACHINE, machine)],
          }
        : {
            description: `${description} A dashed line shows the P95 recomputed from 2 s samples.`,
            legend: [
              { label: MACHINE, dashed: false },
              { label: SAMPLES, dashed: true },
            ],
            sample: formatMeasureParts(samples.at(-1) ?? null, unit).value,
            series: [buildLine(MACHINE, machine), buildLine(SAMPLES, samples)],
          })}
      title={title}
      x={buildNightAxis(summary, markers)}
    />
  );
}
