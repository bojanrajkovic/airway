import type { BucketRows } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useId, useState } from "react";
import { formatSeconds } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "../ui/aria/Button.tsx";
import { ResultTable } from "../ui/ResultTable.tsx";
import { formatBreakdownLabel, formatBucketLabel, formatGroupLabel } from "./labels.ts";
import { buildRowColumns, buildRowLink } from "./rows.ts";
import styles from "./Rows.module.css";
import type { Selection } from "./selection.ts";

/** The panel lists this many rows until "Show all" is pressed. */
const FIRST_ROWS = 20;

/** Resolves to the query, its result, the selected group and bucket, and the bucket's rows. */
type RowsProps = {
  spec: QuerySpec;
  result: QueryResult;
  selection: Selection;
  rows: BucketRows;
};

/**
 * Renders the rows behind a selected group, or behind one bucket of it, under a heading with the
 * bucket, the group, and the row count. Each row links to the waveform viewer around the row's
 * time, except the row of a night without detail files. The table lists the first 20 rows, and a
 * button shows the rest.
 */
export function Rows({ spec, result, selection, rows }: RowsProps): React.JSX.Element {
  const zone = useHomeZone();
  const id = useId();
  const [showAll, setShowAll] = useState(false);
  const columns = buildRowColumns(
    rows.columns,
    spec,
    rows.rows.map(({ values }) => values),
  );
  const breakdowns = result.columns.filter(({ key }) => key.startsWith("b"));
  const count = rows.rows.length;
  const shown = showAll ? rows.rows : rows.rows.slice(0, FIRST_ROWS);

  return (
    <section aria-labelledby={`${id}-title`} className={styles.rows}>
      <div>
        <h2 className={styles.title} id={`${id}-title`}>
          {formatBucketLabel(selection.bucket, result, zone)}
        </h2>
        <p className={styles.summary}>
          {formatGroupLabel(selection.group, breakdowns, zone)} ·{" "}
          {rows.truncated
            ? `first ${String(count)} rows`
            : `${String(count)} ${count === 1 ? "row" : "rows"}`}
        </p>
      </div>
      {count === 0 ? (
        <p className={styles.summary}>No rows match this selection.</p>
      ) : (
        <ResultTable
          aria-label="Rows"
          columns={columns.map(({ column }) => column)}
          footer={null}
          id={id}
          rows={shown.map((row, index) => {
            const href = buildRowLink(row, rows.columns, zone);

            return {
              id: String(index),
              cells: columns.map(({ column, at }) => {
                const value = row.values[at] ?? null;

                // The Night column has the date, so the Time column shows the time alone.
                if (column.key === "ts" && value instanceof Temporal.Instant) {
                  return formatSeconds(value, zone, false);
                }

                return typeof value === "string"
                  ? formatBreakdownLabel(value, column, zone)
                  : value;
              }),
              lead: null,
              ...(href === undefined ? {} : { href }),
            };
          })}
        />
      )}
      {showAll || count <= FIRST_ROWS ? null : (
        <Button
          onPress={() => {
            setShowAll(true);
          }}
          variant="secondary"
        >
          Show all {count} rows
        </Button>
      )}
      {rows.truncated ? (
        <p className={styles.summary}>
          This selection has more than {count} rows. Narrow the filters or choose fewer nights to
          see the rest.
        </p>
      ) : null}
    </section>
  );
}
