import { Chart } from "../charts/Chart.tsx";
import { MARKER_KINDS, MARKER_LABELS, type Marker } from "../charts/markers.ts";
import { MarkerShape } from "../charts/MarkerShape.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { useChartHeight } from "../charts/useChartHeight.ts";
import { buildLineSeries, buildYAxis } from "./lineSeries.ts";
import type { TableChart } from "./tableChart.ts";
import styles from "./TableCharts.module.css";

/**
 * Resolves to the charts that `buildTableChart` returned for a table, the settings changes and
 * notes to mark, and the table's `id`, which each chart sets as its `aria-describedby`.
 */
type TableChartsProps = { chart: TableChart; tableId: string; markers: Marker[] };

/**
 * Renders one line chart per line of `chart`, each with its own y axis, because the columns can
 * differ in scale. A heading above each chart shows the column's label and unit. The charts ignore
 * clicks and keys, and the table is their text alternative. Each chart draws `markers`. When
 * `markers` has entries, a legend of the marker shapes renders above the charts.
 */
export function TableCharts({ chart, tableId, markers }: TableChartsProps): React.JSX.Element {
  const theme = useChartTheme();
  const height = useChartHeight();

  return (
    <div className={styles.panel}>
      {markers.length === 0 ? null : (
        <ul aria-label="Legend" className={styles.legend}>
          {MARKER_KINDS.map((kind) => (
            <li className={styles.key} key={kind}>
              <MarkerShape kind={kind} />
              {MARKER_LABELS[kind]}
            </li>
          ))}
        </ul>
      )}
      {chart.lines.map(({ column, unit, data }, index) => (
        // Two columns of a table can have the same label.
        // oxlint-disable-next-line react/no-array-index-key -- the lines keep their order
        <section className={styles.chart} key={index}>
          <h3 className={styles.heading}>
            {column} <span className={styles.detail}>{unit.unit}</span>
          </h3>
          <Chart
            aria-describedby={tableId}
            aria-label={`Line chart of ${column}`}
            height={height}
            option={{ yAxis: buildYAxis([{ data }]) }}
            series={[
              buildLineSeries({
                name: column,
                unit,
                data,
                color: theme.series[0] ?? "",
                dashed: false,
              }),
            ]}
            x={{ ...chart.x, markers }}
          />
        </section>
      ))}
    </div>
  );
}
