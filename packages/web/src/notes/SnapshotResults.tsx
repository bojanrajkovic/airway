import type { Snapshot } from "@airway/contract/api/procedures";
import type { Marker } from "../charts/markers.ts";
import { useId } from "react";
import { formatNumber } from "../lib/format.ts";
import { ResultsSection } from "../components/ResultsSection.tsx";
import { ResultTable } from "../components/ResultTable.tsx";
import { TableCharts } from "../components/TableCharts.tsx";
import { buildSnapshotTable } from "./snapshot.ts";

/**
 * Resolves to a finding's snapshot (as `findings.get` returns it), whether the snapshot is outdated, and the settings changes and notes that its charts mark. `outdated` is true
 * when the version of the derived tables has changed since the snapshot ran.
 */
type SnapshotResultsProps = { snapshot: Snapshot; outdated: boolean; markers: Marker[] };

/**
 * Renders a finding's snapshot in a `ResultsSection`:
 *
 * - a header line that says when the snapshot's query ran and how many rows the snapshot has;
 * - the "Outdated." banner for an outdated snapshot;
 * - one line chart per calculation, with `markers`, when `buildSnapshotTable` returns a chart;
 * - the "Truncated." banner when the snapshot stores only the first rows of the query's result;
 * - the table, with a bar in each cell of a column on which `buildSnapshotTable` set `barMax`.
 */
export function SnapshotResults({
  snapshot: { ranAt, result },
  outdated,
  markers,
}: SnapshotResultsProps): React.JSX.Element {
  const tableId = useId();
  const { columns, rows, chart } = buildSnapshotTable(result);
  const shown = `${chart === null ? "the table shows" : "the table and the charts show"} only the first ${formatNumber(rows.length, 0)}`;

  return (
    <ResultsSection
      charts={
        chart === null ? null : <TableCharts chart={chart} markers={markers} tableId={tableId} />
      }
      count={rows.length}
      noun="row"
      outdated={
        outdated
          ? "airway's calculations have changed since this finding was saved. Open the query in the explorer to see its current result."
          : null
      }
      ranAt={ranAt}
      summary={null}
      titleId={`${tableId}-title`}
      truncated={
        result.truncated
          ? `The query returned more rows than a snapshot stores, so ${shown}. Open the query in the explorer to see every row.`
          : null
      }
    >
      <ResultTable
        aria-label="Snapshot"
        columns={columns}
        footer={null}
        id={tableId}
        rows={rows.map((cells, index) => ({ id: String(index), cells, lead: null }))}
      />
    </ResultsSection>
  );
}
