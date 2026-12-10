import { Chart } from "../charts/Chart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { CHART_HEIGHT, lineSeries } from "./lineSeries.ts";
import type { TableChart } from "./tableChart.ts";
import styles from "./TableCharts.module.css";

/**
 * Resolves to the charts that `tableChart` returned for a table, and the `id` of that table, which
 * each chart sets as its `aria-describedby`.
 */
export type TableChartsProps = { chart: TableChart; tableId: string };

/**
 * Renders one line chart per line of `chart`, each under the column's label and with its own y
 * axis, because the columns can differ in scale. The charts ignore clicks and keys, and the table
 * is their text alternative.
 */
export function TableCharts({ chart, tableId }: TableChartsProps): React.JSX.Element {
  const theme = useChartTheme();

  return (
    <div className={styles.panel}>
      {chart.lines.map(({ column, unit, data }, index) => (
        // Two columns of a table can have the same label.
        // oxlint-disable-next-line react/no-array-index-key -- the lines keep their order
        <section className={styles.chart} key={index}>
          <h3 className={styles.heading}>{column}</h3>
          <Chart
            aria-describedby={tableId}
            aria-label={`Line chart of ${column}`}
            height={CHART_HEIGHT}
            option={{ yAxis: { type: "value", splitNumber: 2 } }}
            series={[
              lineSeries({ name: column, unit, data, color: theme.series[0] ?? "", dashed: false }),
            ]}
            x={chart.x}
          />
        </section>
      ))}
    </div>
  );
}
