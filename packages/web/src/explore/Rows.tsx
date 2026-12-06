import type { BucketRows } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import { SummaryStep } from "@airway/contract/api/summary";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useId, useState } from "react";
import { axisTitle } from "../charts/axes.ts";
import { formatCell } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "../ui/aria/Button.tsx";
import { ResultTable } from "../ui/ResultTable.tsx";
import { SUMMARY_STEPS } from "./chartSeries.ts";
import { breakdownLabel, groupLabel, nightsLabel } from "./labels.ts";
import { rowColumns, rowLink } from "./rows.ts";
import styles from "./Rows.module.css";
import type { Bucket, Selection } from "./selection.ts";

/** The panel lists this many rows until "Show all" is pressed. */
const FIRST_ROWS = 20;

/** Resolves to the query, its result, the selected group and bucket, and the bucket's rows. */
export type RowsProps = {
  spec: QuerySpec;
  result: QueryResult;
  selection: Selection;
  rows: BucketRows;
};

/**
 * Returns a bucket's heading: the time of an instant bucket, the nights of a date bucket, or the
 * result's nights when the bucket is null.
 */
function bucketLabel(bucket: Bucket | null, result: QueryResult, zone: string): string {
  if (bucket === null) {
    return nightsLabel(result.nights);
  }

  if (bucket instanceof Temporal.Instant) {
    return formatCell(bucket, undefined, zone);
  }

  const granularity = result.series?.granularity;
  const step = granularity === undefined ? undefined : SUMMARY_STEPS[granularity];

  return axisTitle(
    { kind: "night", step: step ?? SummaryStep.Night, buckets: [] },
    bucket.toString(),
    zone,
  );
}

/**
 * Renders the rows behind a selected group, or behind one bucket of it, under a heading with the
 * bucket, the group, and the row count. Each row opens the waveform viewer around its time. The
 * table lists the first 20 rows, and a button shows the rest.
 */
export function Rows({ spec, result, selection, rows }: RowsProps): React.JSX.Element {
  const zone = useHomeZone();
  const id = useId();
  const [showAll, setShowAll] = useState(false);
  const columns = rowColumns(rows.columns, spec);
  const breakdowns = result.columns.filter(({ key }) => key.startsWith("b"));
  const count = rows.rows.length;
  const shown = showAll ? rows.rows : rows.rows.slice(0, FIRST_ROWS);

  return (
    <section aria-labelledby={`${id}-title`} className={styles.rows}>
      <div>
        <h2 className={styles.title} id={`${id}-title`}>
          {bucketLabel(selection.bucket, result, zone)}
        </h2>
        <p className={styles.summary}>
          {groupLabel(selection.group, breakdowns, zone)} ·{" "}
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
          rows={shown.map((row, index) => ({
            id: String(index),
            cells: columns.map(({ column, at }) => {
              const value = row.values[at] ?? null;

              return typeof value === "string" ? breakdownLabel(value, column, zone) : value;
            }),
            lead: null,
            href: rowLink(row, zone),
          }))}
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
