import type { Snapshot } from "@airway/contract/api/procedures";
import type { Cell, ResultColumn } from "@airway/contract/api/query";
import { BUCKET_LABELS, SummaryStep } from "@airway/contract/api/summary";
import { valuesOf } from "@airway/contract/enum";
import { toNumberOrNull } from "../components/lineSeries.ts";
import type { TableColumn } from "../components/ResultTable.tsx";
import { buildTableChart, type TableChart } from "../components/tableChart.ts";

type Stored = Snapshot["result"];
type Kind = ResultColumn["kind"];

/**
 * Resolves to what the finding's page draws for a snapshot. `columns` and `rows` describe the
 * table. `chart` describes the line charts, and is null for a snapshot that the page draws without
 * line charts.
 */
type SnapshotTable = { columns: TableColumn[]; rows: Cell[][]; chart: TableChart | null };

/**
 * Returns whether the version of the derived tables has changed since `snapshot` ran.
 * `currentVersion` is the `derivedVersion` that `app.status` returns. It's null before the first
 * import, and `isOutdated` returns false for a null version.
 */
export const isOutdated = (snapshot: Snapshot, currentVersion: number | null): boolean =>
  currentVersion !== null && snapshot.derivedVersion !== currentVersion;

const isTime = (kind: TableColumn["kind"]): boolean => kind === "timestamp" || kind === "date";
const isNumber = (kind: Kind): boolean => kind === "number" || kind === "integer";
// A result's breakdown columns have the keys `b0`, `b1`, and so on, and its calculation columns
// have the keys `c0`, `c1`, and so on.
const isCalculation = ({ key }: ResultColumn): boolean => key.startsWith("c");

/**
 * Returns a stored cell as the value that the table formats. A snapshot stores a date or a time as
 * the text from Temporal's `toString`, so `toCell` parses that text with `Temporal.PlainDate.from`
 * or `Temporal.Instant.from`.
 */
function toCell(cell: Stored["rows"][number][number], kind: Kind | undefined): Cell {
  if (typeof cell !== "string") {
    return cell;
  }

  if (kind === "timestamp") {
    return Temporal.Instant.from(cell);
  }

  return kind === "date" ? Temporal.PlainDate.from(cell) : cell;
}

/**
 * Returns `column` with the kind that `buildTableChart` reads. `buildTableChart` can use the bucket
 * column or a breakdown as the x axis, and can draw a calculation as a line. For a calculation that
 * returns a time, such as `MIN(ts)`, and for a breakdown of numbers, such as a session number,
 * `toChartColumn` sets the kind to `enum`, so `buildTableChart` treats the column as labels.
 */
const toChartColumn = (column: ResultColumn): TableColumn =>
  (isCalculation(column) ? isNumber(column.kind) : isTime(column.kind))
    ? column
    : { ...column, kind: "enum" };

/**
 * Returns the largest value of the column at `index`. Returns null when the column has a negative
 * value or when all of its values are null or 0, and `buildSnapshotTable` then leaves the column's
 * `barMax` unset. A column with a negative value has no bars, because a bar's length can't show
 * a value below zero.
 */
function barMaxOf(rows: Cell[][], index: number): number | null {
  const values = rows.flatMap((row) => toNumberOrNull(row[index]) ?? []);
  const max = Math.max(0, ...values);

  return values.some((value) => value < 0) || max === 0 ? null : max;
}

/**
 * Returns the step of a snapshot's bucket column, which the server labels with `BUCKET_LABELS`.
 * Returns undefined when `column` isn't a bucket column of whole nights.
 */
const stepOf = (column: ResultColumn | undefined): SummaryStep | undefined =>
  column?.key === "bucket" && column.kind === "date"
    ? valuesOf(SummaryStep).find((step) => BUCKET_LABELS[step] === column.label)
    : undefined;

/**
 * Returns a snapshot's table and charts.
 *
 * - **Rows.** `toCell` parses each cell of a `date` or `timestamp` column into a Temporal value.
 * - **Lines.** When the bucket column or a breakdown contains dates or times, `buildTableChart`
 *   charts each calculation over it. `chart` is null when two rows have the same date or time, as
 *   in a snapshot with a step and a breakdown. A line through those rows would join values of
 *   different groups.
 * - **Bars.** A snapshot with at least two rows and no date or time column to chart over is a list
 *   of groups. `buildSnapshotTable` sets `barMax` on each of its number calculations to the
 *   column's largest value, so the table draws a bar in each of the column's cells.
 */
export function buildSnapshotTable({ columns, rows: stored }: Stored): SnapshotTable {
  const rows = stored.map((row) => row.map((cell, index) => toCell(cell, columns[index]?.kind)));
  const chartColumns = columns.map(toChartColumn);

  if (chartColumns.some(({ kind }) => isTime(kind))) {
    const chart = buildTableChart(chartColumns, rows);
    // The bucket column comes first, so a chart with a date axis is a chart over the buckets.
    const step = stepOf(columns[0]);

    return {
      columns,
      rows,
      chart:
        chart?.x.kind === "date" && step !== undefined
          ? { ...chart, x: { ...chart.x, step } }
          : chart,
    };
  }

  return {
    columns: columns.map((column, index): TableColumn => {
      const barMax =
        rows.length > 1 && isCalculation(column) && isNumber(column.kind)
          ? barMaxOf(rows, index)
          : null;

      return barMax === null ? column : { ...column, barMax };
    }),
    rows,
    chart: null,
  };
}
