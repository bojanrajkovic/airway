import type { ResultColumn } from "@airway/contract/api/query";
import { CalculationOp, type QuerySpec } from "@airway/contract/query/spec";
import { Chart, type Series } from "../charts/Chart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { lonePoints, type ResultChart } from "./chartSeries.ts";
import styles from "./ChartPanel.module.css";
import { colorValue, lineColor } from "./colors.ts";
import { groupLabel, STEP_PERIODS } from "./labels.ts";
import { Swatch } from "./Swatch.tsx";

const CHART_HEIGHT = 160;
// The diameter of the dot that marks a lone point.
const DOT_SIZE = 5;
const NO_UNIT = { unit: "", decimals: 0 };

/**
 * Resolves to the pivoted result, the spec that produced it, the result's breakdown columns, and the
 * ID of the table that describes the charts. `groupLabel` uses the breakdown columns to label each
 * group.
 */
export type ChartPanelProps = {
  chart: ResultChart;
  spec: QuerySpec;
  breakdowns: ResultColumn[];
  describedBy: string;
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
 * its event type's color; any other breakdown uses the series colors by rank. Every line is solid,
 * and a point with no value on either side renders as a dot.
 */
export function ChartPanel({
  chart,
  spec,
  breakdowns,
  describedBy,
}: ChartPanelProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const groups = chart.groups.slice(0, chart.charted);

  return (
    <div className={styles.panel}>
      {groups.length === 0 ? null : (
        <ul aria-label="Charted groups" className={styles.legend}>
          {groups.map((group) => (
            <li className={styles.key} key={group.rank}>
              <Swatch color={lineColor(group, breakdowns)} />
              {groupLabel(group, breakdowns, zone)}
            </li>
          ))}
        </ul>
      )}
      {chart.calculations.map((calculation) => {
        const { column } = calculation;

        if (calculation.kind === "time") {
          return (
            <p className={styles.time} key={column.key}>
              <strong>{column.label}</strong> gives a {column.kind === "date" ? "date" : "time"}, so
              it has no chart. Its values are in the table.
            </p>
          );
        }

        const detail = headingDetail(column, spec, chart);
        const lines = calculation.lines.slice(0, chart.charted);
        const series = lines.map(({ group, data }): Series => {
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
            lineStyle: { type: "solid", color },
          };
        });

        return (
          <section className={styles.chart} key={column.key}>
            <h3 className={styles.heading}>
              {column.label} <span className={styles.detail}>{detail}</span>
            </h3>
            <Chart
              aria-describedby={describedBy}
              aria-label={`${column.label} ${detail}, one line for each of ${String(lines.length)} groups: ${series.map(({ name }) => name).join(", ")}.`}
              height={CHART_HEIGHT}
              option={{ yAxis: { type: "value", splitNumber: 2 } }}
              series={series}
              x={chart.x}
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
