import { WEB_ROW_LIMIT } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { useId } from "react";
import { formatNumber } from "../lib/format.ts";
import { ResultsSection } from "../components/ResultsSection.tsx";
import { ResultTable } from "../components/ResultTable.tsx";
import { buildTableChart } from "../components/tableChart.ts";
import { TableCharts } from "../components/TableCharts.tsx";
import { buildSqlColumns } from "./sqlResult.ts";

/** Resolves to a SQL statement's result and when the statement ran. */
type SqlResultsProps = { result: SqlResult; ranAt: Temporal.Instant };

/**
 * Renders a SQL statement's result in a `ResultsSection`:
 *
 * - a header line that says when the statement ran and how many rows it returned;
 * - one line chart for each of the first ten number columns, when `buildTableChart` finds a time
 *   column to chart them over;
 * - a banner when the server truncated the result;
 * - the table, with values in stored units.
 */
export function SqlResults({ result, ranAt }: SqlResultsProps): React.JSX.Element {
  const tableId = useId();
  const columns = buildSqlColumns(result);
  const chart = buildTableChart(columns, result.rows);
  const limit = formatNumber(WEB_ROW_LIMIT, 0);

  return (
    <ResultsSection
      charts={chart === null ? null : <TableCharts chart={chart} markers={[]} tableId={tableId} />}
      count={result.rows.length}
      noun="row"
      outdated={null}
      ranAt={ranAt}
      summary={null}
      titleId={`${tableId}-title`}
      truncated={
        result.truncated
          ? `The statement returned more than ${limit} rows, so the table and the charts show only the first ${limit}. Add a filter or an aggregate to the statement to return fewer rows.`
          : null
      }
    >
      <ResultTable
        aria-label="Results"
        columns={columns}
        footer={null}
        id={tableId}
        rows={result.rows.map((cells, index) => ({ id: String(index), cells, lead: null }))}
      />
    </ResultsSection>
  );
}
