import type { QueryResult } from "@airway/contract/api/query";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useId, useState } from "react";
import type { Marker } from "../charts/markers.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { ResultTable, type ResultRow } from "../components/ResultTable.tsx";
import { ChartPanel } from "./ChartPanel.tsx";
import { buildChartSeries } from "./chartSeries.ts";
import { getLineColor } from "./colors.ts";
import type { Selection } from "./selection.ts";
import {
  formatBreakdownLabel,
  formatNightsLabel,
  toShownColumns,
  STEP_LABELS,
  formatTruncatedMessage,
} from "./labels.ts";
import { ResultsSection } from "../components/ResultsSection.tsx";
import { Swatch } from "./Swatch.tsx";

/**
 * Resolves to what the results area shows: the spec, its result, when the query ran, and the
 * settings changes and notes that the charts mark.
 *
 * `selection` is the selected group and bucket. `onSelect` receives the group of a clicked table
 * row, or the group and bucket of a clicked chart point.
 */
type ResultsProps = {
  spec: QuerySpec;
  result: QueryResult;
  ranAt: Temporal.Instant;
  markers: Marker[];
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
};

/**
 * Renders a query's results from top to bottom:
 *
 * - a header line with the step, the nights, and when the query ran;
 * - the charts;
 * - a banner when the server truncated the result;
 * - the table.
 *
 * The table lists every group, and each charted group's row starts with a swatch of its line's
 * color. While the pointer is over a group's row or the row has focus, the charts emphasize the
 * group's line. If the group isn't charted, each chart adds the group's line as a dashed line. A
 * query with breakdowns also has an "All groups" row under the table, which shows the result's
 * totals.
 */
export function Results({
  spec,
  result: loaded,
  ranAt,
  markers,
  selection,
  onSelect,
}: ResultsProps): React.JSX.Element {
  const result = { ...loaded, columns: toShownColumns(loaded.columns, spec) };
  const zone = useHomeZone();
  const tableId = useId();
  // The rank of the group whose table row is under the pointer or has focus.
  const [active, setActive] = useState<number | null>(null);
  const chart = buildChartSeries(result, spec, zone);
  const breakdowns = result.columns.filter(({ key }) => key.startsWith("b"));
  const step = result.series === undefined ? "Totals only" : STEP_LABELS[result.series.granularity];
  const rows = result.groups.map((group): ResultRow => ({
    id: String(group.rank),
    cells: [
      ...breakdowns.map((column, index) =>
        formatBreakdownLabel(group.breakdowns[index] ?? null, column, zone),
      ),
      ...group.totals,
    ],
    lead:
      chart !== null && breakdowns.length > 0 && group.rank <= chart.charted ? (
        <Swatch color={getLineColor(group, breakdowns)} />
      ) : null,
  }));
  const footer =
    breakdowns.length === 0
      ? null
      : ["All groups", ...breakdowns.slice(1).map(() => ""), ...result.totals];

  return (
    <ResultsSection
      charts={
        chart === null ? null : (
          <ChartPanel
            breakdowns={breakdowns}
            chart={chart}
            describedBy={tableId}
            active={active}
            markers={markers}
            onSelect={onSelect}
            selection={selection}
            spec={spec}
          />
        )
      }
      count={result.series === undefined ? result.groups.length : result.series.rows.length}
      noun={result.series === undefined ? "group" : "row"}
      outdated={null}
      ranAt={ranAt}
      summary={`${step} · ${formatNightsLabel(result.nights)}`}
      titleId={`${tableId}-title`}
      truncated={result.truncated ? formatTruncatedMessage(result, spec) : null}
    >
      <ResultTable
        aria-label="Results"
        columns={result.columns}
        footer={footer}
        id={tableId}
        onRowActiveChange={(id, isActive) => {
          const rank = Number(id);

          setActive((current) => (isActive ? rank : current === rank ? null : current));
        }}
        rows={rows}
        selection={{
          selectedId: selection === null ? null : String(selection.group.rank),
          onSelect: (id) => {
            const group = result.groups.find(({ rank }) => String(rank) === id);

            if (group !== undefined) {
              onSelect({ group, bucket: null });
            }
          },
        }}
      />
    </ResultsSection>
  );
}
