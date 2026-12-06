import type { ResultColumn } from "@airway/contract/api/query";
import { CalculationOp, type QuerySpec } from "@airway/contract/query/spec";
import clsx from "clsx";
import { useState } from "react";
import { axisTitle } from "../charts/axes.ts";
import { Chart, type Series } from "../charts/Chart.tsx";
import { MARKER_PATHS, type Marker } from "../charts/markers.ts";
import { useChartTheme } from "../charts/theme.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { axisBuckets, chartKey } from "./chartKeys.ts";
import { lonePoints, type ResultChart } from "./chartSeries.ts";
import styles from "./ChartPanel.module.css";
import { colorValue, lineColor } from "./colors.ts";
import { groupLabel, STEP_PERIODS } from "./labels.ts";
import { bucketX, pickBucket, type Selection } from "./selection.ts";
import { Swatch } from "./Swatch.tsx";

const CHART_HEIGHT = 160;
// The diameter of the dot that marks a lone point.
const DOT_SIZE = 5;
const NO_UNIT = { unit: "", decimals: 0 };
const MARKER_KEYS: { kind: Marker["kind"]; label: string }[] = [
  { kind: "settings", label: "settings change" },
  { kind: "note", label: "note" },
];

/**
 * Resolves to the pivoted result, the spec that produced it, the result's breakdown columns, the
 * ID of the table that describes the charts, the settings changes and notes to mark, and the rank
 * of the active group. A group is active while the pointer is over its table row or the row has
 * focus. `selection` is the selected group and bucket, and `onSelect` receives a chart click's
 * group and bucket. `groupLabel` uses the breakdown columns to label each group.
 */
export type ChartPanelProps = {
  chart: ResultChart;
  spec: QuerySpec;
  breakdowns: ResultColumn[];
  describedBy: string;
  markers: Marker[];
  active: number | null;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
};

/**
 * Returns the muted text after a chart's heading. For a count, the text says what it counts per
 * period, such as `events per week`. For any other calculation, the text is the unit.
 */
function headingDetail(column: ResultColumn, spec: QuerySpec, chart: ResultChart): string {
  const op = spec.calculations[Number(column.key.slice(1))]?.op;
  const period = `per ${STEP_PERIODS[chart.granularity]}`;

  if (op === CalculationOp.Count) {
    return `${spec.dataset} ${period}`;
  }

  return op === CalculationOp.CountDistinct ? period : (column.unit?.unit ?? "");
}

/**
 * Renders the legend of the charted groups, then one chart per calculation with a line per group,
 * then a caption with the number of groups charted. For a calculation that returns a time or a
 * date, it renders a line of text in place of the chart. With a `type` breakdown, each line uses
 * its event type's color; any other breakdown uses the series colors by rank. Each charted group's
 * line is solid, and a point with no value on either side renders as a dot. Each chart draws
 * `markers`, and the legend ends with a key for the settings change and note shapes. Each chart
 * emphasizes the active group's line. When the active group isn't one of the charted groups, each
 * chart adds the group's line as a dashed line. Each chart marks the selected bucket on the
 * selected group's line. On a chart with focus, the arrow keys move a pending selection, and Enter
 * passes it to `onSelect`.
 */
export function ChartPanel({
  chart,
  spec,
  breakdowns,
  describedBy,
  markers,
  active,
  selection,
  onSelect,
}: ChartPanelProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const groups = chart.groups.slice(0, chart.charted);
  const marked = markers.length > 0;
  const activeGroup = chart.groups.find(({ rank }) => rank === active);
  const [cursor, setCursor] = useState<{ chart: string; selection: Selection } | null>(null);

  return (
    <div className={styles.panel}>
      {groups.length === 0 && !marked ? null : (
        <ul aria-label="Legend" className={styles.legend}>
          {groups.map((group) => (
            <li className={styles.key} key={group.rank}>
              <Swatch color={lineColor(group, breakdowns)} />
              {groupLabel(group, breakdowns, zone)}
            </li>
          ))}
          {marked
            ? MARKER_KEYS.map(({ kind, label }) => (
                <li className={clsx(styles.key, styles.marker)} key={kind}>
                  <svg aria-hidden="true" className={styles.shape} viewBox="0 0 10 10">
                    <path d={MARKER_PATHS[kind]} />
                  </svg>
                  {label}
                </li>
              ))
            : null}
        </ul>
      )}
      {chart.calculations.map((calculation) => {
        const { column } = calculation;

        if (calculation.kind === "time") {
          return (
            <p className={styles.time} key={column.key}>
              <strong>{column.label}</strong> is a {column.kind === "date" ? "date" : "time"}, so it
              isn’t charted. Its values are in the table.
            </p>
          );
        }

        const detail = headingDetail(column, spec, chart);
        const lines = calculation.lines.filter(
          ({ group }, index) => index < chart.charted || group.rank === active,
        );
        const series = lines.map(({ group, data }, index): Series => {
          const color = colorValue(lineColor(group, breakdowns), theme);
          const lone = lonePoints(data.map((point) => (Array.isArray(point) ? point[1] : point)));

          return {
            type: "line",
            name: groupLabel(group, breakdowns, zone),
            unit: column.unit ?? NO_UNIT,
            data,
            connectNulls: false,
            showSymbol: true,
            // ECharts skips symbols on a crowded axis unless `showAllSymbol` is true.
            showAllSymbol: true,
            // Turns off the animation that grows the dots in one by one after the first draw.
            animation: false,
            symbol: "circle",
            symbolSize: (_value: unknown, { dataIndex }: { dataIndex: number }) =>
              lone[dataIndex] === true ? DOT_SIZE : 0,
            itemStyle: { color },
            // A dashed line is the active group's when it isn't one of the charted groups.
            lineStyle: { type: index < chart.charted ? "solid" : "dashed", color },
            // Fades the other lines while `Chart` highlights the active group's line.
            emphasis: { focus: "series", scale: false },
          };
        });
        const charted = series.slice(0, chart.charted).map(({ name }) => name);
        // The arrow keys move a pending selection that only this chart draws. Enter passes it to
        // onSelect.
        const moved = cursor?.chart === column.key ? cursor.selection : null;
        const shown = moved ?? selection;
        const selectedIndex = lines.findIndex(({ group }) => group.rank === shown?.group.rank);
        const bucket = selectedIndex === -1 ? null : (shown?.bucket ?? null);

        return (
          <section className={styles.chart} key={column.key}>
            <div className={styles.headingRow}>
              <h3 className={styles.heading}>
                {column.label} <span className={styles.detail}>{detail}</span>
              </h3>
              <p aria-live="polite" className={styles.status}>
                {moved?.bucket === null || moved?.bucket === undefined
                  ? null
                  : `Selected: ${axisTitle(chart.x, bucketX(moved.bucket), zone)} · ${groupLabel(moved.group, breakdowns, zone)}`}
              </p>
            </div>
            <Chart
              aria-describedby={describedBy}
              aria-label={`${column.label} ${detail}. ${charted.length === 1 ? "1 line" : `${String(charted.length)} lines`}: ${charted.join(", ")}. Press the arrow keys to move the selection and Enter to show its rows.`}
              height={CHART_HEIGHT}
              {...(activeGroup === undefined
                ? {}
                : { highlight: groupLabel(activeGroup, breakdowns, zone) })}
              onBlur={() => {
                setCursor(null);
              }}
              onKeyDown={(event) => {
                const buckets = axisBuckets(chart.x, calculation.lines.slice(0, chart.charted));
                const action = chartKey(event.key, shown, groups, buckets);

                if (action.kind !== "ignore") {
                  event.preventDefault();
                  setCursor({ chart: column.key, selection: action.selection });
                }

                if (action.kind === "select") {
                  onSelect(action.selection);
                }
              }}
              onSelect={({ x, seriesIndex }) => {
                const line = lines[seriesIndex];

                if (line !== undefined) {
                  onSelect({ group: line.group, bucket: pickBucket(x) });
                }
              }}
              option={{ yAxis: { type: "value", splitNumber: 2 } }}
              {...(bucket === null
                ? {}
                : { selected: { x: bucketX(bucket), seriesIndex: selectedIndex } })}
              series={series}
              x={{ ...chart.x, markers }}
            />
          </section>
        );
      })}
      {breakdowns.length === 0 ? null : (
        <p className={styles.caption}>
          {chart.charted} of {chart.total} {chart.total === 1 ? "group" : "groups"} charted
        </p>
      )}
    </div>
  );
}
