import { WEB_ROW_LIMIT } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { useId } from "react";
import { Chart } from "../charts/Chart.tsx";
import { useChartTheme } from "../charts/theme.ts";
import { formatInstant, formatNumber, shortNightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { ResultTable } from "../ui/ResultTable.tsx";
import chartStyles from "./ChartPanel.module.css";
import { CHART_HEIGHT, lineSeries } from "./lineSeries.ts";
import styles from "./Results.module.css";
import { sqlChart, sqlColumns } from "./sqlResult.ts";

/** Resolves to a SQL statement's result and when the statement ran. */
export type SqlResultsProps = { result: SqlResult; ranAt: Temporal.Instant };

/**
 * Renders a SQL statement's result from top to bottom:
 *
 * - a header line that says when the statement ran and how many rows it returned;
 * - one line chart for each of the first ten number columns, when `sqlChart` finds a time column
 *   to chart them over;
 * - a banner when the server truncated the result;
 * - the table, with values in stored units.
 *
 * The charts ignore clicks and keys, and the table is their text alternative.
 */
export function SqlResults({ result, ranAt }: SqlResultsProps): React.JSX.Element {
  const zone = useHomeZone();
  const theme = useChartTheme();
  const tableId = useId();
  const chart = sqlChart(result, zone);
  const ranDate = shortNightLabel(ranAt.toZonedDateTimeISO(zone).toPlainDate());
  const limit = formatNumber(WEB_ROW_LIMIT, 0);

  return (
    <section aria-labelledby={`${tableId}-title`} className={styles.results}>
      <div className={styles.header}>
        <h2 className={styles.title} id={`${tableId}-title`}>
          <strong>Results</strong>
        </h2>
        <p className={styles.ran}>
          Ran {ranDate} at {formatInstant(ranAt, zone)} · {formatNumber(result.rows.length, 0)}{" "}
          {result.rows.length === 1 ? "row" : "rows"}
        </p>
      </div>
      {chart === null ? null : (
        <div className={chartStyles.panel}>
          {chart.lines.map(({ column, unit, data }, index) => (
            // Two columns of a result can have the same name.
            // oxlint-disable-next-line react/no-array-index-key -- the lines keep their order
            <section className={chartStyles.chart} key={index}>
              <h3 className={chartStyles.heading}>{column}</h3>
              <Chart
                aria-describedby={tableId}
                aria-label={`Line chart of ${column}`}
                height={CHART_HEIGHT}
                option={{ yAxis: { type: "value", splitNumber: 2 } }}
                series={[
                  lineSeries({
                    name: column,
                    unit,
                    data,
                    color: theme.series[0] ?? "",
                    dashed: false,
                  }),
                ]}
                x={chart.x}
              />
            </section>
          ))}
        </div>
      )}
      {result.truncated ? (
        <p className={styles.truncated}>
          <strong>Truncated.</strong>{" "}
          <span>
            The statement returned more than {limit} rows, so the table and the charts show only the
            first {limit}. Add a filter or an aggregate to the statement to return fewer rows.
          </span>
        </p>
      ) : null}
      <ResultTable
        aria-label="Results"
        columns={sqlColumns(result)}
        footer={null}
        id={tableId}
        rows={result.rows.map((cells, index) => ({ id: String(index), cells, lead: null }))}
      />
    </section>
  );
}
