import { canonicalJson } from "@airway/contract/query/canonical";
import type { QuerySpec } from "@airway/contract/query/spec";
import { Link } from "@tanstack/react-router";
import { VisuallyHidden } from "react-aria-components/VisuallyHidden";
import type { TimeAxis } from "../charts/axes.ts";
import { Chart, type Series } from "../charts/Chart.tsx";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { WhenVisible } from "../ui/WhenVisible.tsx";
import type { MeasureParts } from "./series.ts";
import styles from "./Tile.module.css";
import { TileHead } from "./TileHead.tsx";

/**
 * Resolves to one legend entry, which has a label and a solid or dashed swatch. A dashed swatch marks
 * the chart's second series.
 */
export type LegendKey = { label: string; dashed: boolean };

/**
 * Resolves to a tile's text, link, and chart.
 *
 * - `rule` is the combining-rule label, or null at the night step.
 * - `sample` is the dashed line's latest value, or null when the chart has one line.
 * - `description` summarizes the chart for screen readers.
 * - `spec` is the builder spec that the tile opens in the explorer.
 * - `x` is the chart's axis.
 * - `series` lists the chart's lines.
 * - When `fitAxis` is true, the y axis covers only the chart's values. When it's false, the axis
 *   starts at 0.
 */
export type TileProps = {
  title: string;
  rule: string | null;
  latest: MeasureParts;
  sample: string | null;
  description: string;
  spec: QuerySpec;
  legend: LegendKey[];
  x: TimeAxis;
  series: Series[];
  fitAxis: boolean;
};

/**
 * Renders one trends tile as a single link that contains the title, the combining-rule label, the
 * latest value with its unit, the chart, and the legend. The link's accessible name is its visible text
 * followed by `description`, which screen readers read in place of the chart and the legend. The
 * chart renders once the tile nears the viewport.
 */
export function Tile({
  title,
  rule,
  latest,
  sample,
  description,
  spec,
  legend,
  x,
  series,
  fitAxis,
}: TileProps): React.JSX.Element {
  const height = useChartHeight();

  return (
    <Link className={styles.tile} search={{ q: canonicalJson(spec) }} to="/explore">
      <TileHead rule={rule} title={title}>
        <span className={styles.latest}>
          <span className={styles.value}>{latest.value}</span>
          {sample === null ? null : <span className={styles.sample}> {sample}</span>}
          {latest.unit === "" ? null : <span className={styles.muted}> {latest.unit}</span>}
        </span>
      </TileHead>
      <VisuallyHidden elementType="span">{description}</VisuallyHidden>
      <div aria-hidden="true">
        <WhenVisible height={height}>
          <Chart
            aria-label={description}
            height={height}
            option={{ yAxis: { type: "value", splitNumber: 2, scale: fitAxis } }}
            series={series}
            x={x}
          />
        </WhenVisible>
      </div>
      {legend.length === 0 ? null : (
        <span aria-hidden="true" className={styles.legend}>
          {legend.map(({ label: key, dashed }) => (
            <span className={styles.key} key={key}>
              <svg aria-hidden="true" className={styles.swatch} viewBox="0 0 16 6">
                <line className={dashed ? styles.dashed : undefined} x1="0" x2="16" y1="3" y2="3" />
              </svg>
              {key}
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}
