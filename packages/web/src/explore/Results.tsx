import type { Cell, QueryResult } from "@airway/contract/api/query";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useId, useState } from "react";
import type { Marker } from "../charts/markers.ts";
import { formatInstant, shortNightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { ResultTable, type ResultRow } from "../ui/ResultTable.tsx";
import { ChartPanel } from "./ChartPanel.tsx";
import { chartSeries } from "./chartSeries.ts";
import { lineColor } from "./colors.ts";
import type { Selection } from "./selection.ts";
import {
  breakdownLabel,
  nightsLabel,
  shownColumns,
  STEP_LABELS,
  truncatedMessage,
} from "./labels.ts";
import styles from "./Results.module.css";
import { Swatch } from "./Swatch.tsx";

/**
 * Resolves to what the results area shows: the spec, its result, when the query ran, the totals
 * across all groups, and the settings changes and notes that the charts mark. `allGroups` is null
 * when:
 *
 * - the query has no breakdowns, so its one group is already the total;
 * - the totals are loading;
 * - the totals failed to load.
 *
 * `selection` is the selected group and bucket. `onSelect` receives the group of a clicked table
 * row, or the group and bucket of a clicked chart point.
 */
export type ResultsProps = {
  spec: QuerySpec;
  result: QueryResult;
  ranAt: Temporal.Instant;
  allGroups: Cell[] | null;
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
 * group's line. If the group isn't charted, each chart adds the group's line as a dashed line. An
 * "All groups" row under the table shows `allGroups`.
 */
export function Results({
  spec,
  result: loaded,
  ranAt,
  allGroups,
  markers,
  selection,
  onSelect,
}: ResultsProps): React.JSX.Element {
  const result = { ...loaded, columns: shownColumns(loaded.columns, spec) };
  const zone = useHomeZone();
  const tableId = useId();
  // The rank of the group whose table row is under the pointer or has focus.
  const [active, setActive] = useState<number | null>(null);
  const chart = chartSeries(result, spec, zone);
  const breakdowns = result.columns.filter(({ key }) => key.startsWith("b"));
  const step = result.series === undefined ? "Totals only" : STEP_LABELS[result.series.granularity];
  const ranDate = shortNightLabel(ranAt.toZonedDateTimeISO(zone).toPlainDate());
  const size =
    result.series === undefined
      ? `${String(result.groups.length)} ${result.groups.length === 1 ? "group" : "groups"}`
      : `${String(result.series.rows.length)} ${result.series.rows.length === 1 ? "row" : "rows"}`;
  const rows = result.groups.map((group): ResultRow => ({
    id: String(group.rank),
    cells: [
      ...breakdowns.map((column, index) =>
        breakdownLabel(group.breakdowns[index] ?? null, column, zone),
      ),
      ...group.totals,
    ],
    lead:
      chart !== null && breakdowns.length > 0 && group.rank <= chart.charted ? (
        <Swatch color={lineColor(group, breakdowns)} />
      ) : null,
  }));
  const footer =
    allGroups === null ? null : ["All groups", ...breakdowns.slice(1).map(() => ""), ...allGroups];

  return (
    <section aria-labelledby={`${tableId}-title`} className={styles.results}>
      <div className={styles.header}>
        <h2 className={styles.title} id={`${tableId}-title`}>
          <strong>Results</strong> · {step} · {nightsLabel(result.nights)}
        </h2>
        <p className={styles.ran}>
          Ran {ranDate} at {formatInstant(ranAt, zone)} · {size}
        </p>
      </div>
      {chart === null ? null : (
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
      )}
      {result.truncated ? (
        <p className={styles.truncated}>
          <strong>Truncated.</strong> <span>{truncatedMessage(result, spec)}</span>
        </p>
      ) : null}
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
    </section>
  );
}
