import type { Cell } from "@airway/contract/api/query";
import type { ColumnUnit } from "@airway/contract/registry/units";
import { toZonelessX, type TimeScaleAxis } from "../charts/axes.ts";
import { toNumberOrNull } from "./lineSeries.ts";
import type { TableColumn } from "./ResultTable.tsx";

/** `TableCharts` draws at most this many columns. The table lists every column. */
const CHARTED_COLUMNS = 10;
// A column without a unit, such as a count, shows whole numbers.
const NO_UNIT: ColumnUnit = { unit: "", decimals: 0 };

/**
 * Resolves to one column's line. `column` is the column's label, and `data` has one `[x, value]`
 * point per charted row, with x in epoch milliseconds.
 */
type TableLine = { column: string; unit: ColumnUnit; data: [number, number | null][] };

/**
 * Resolves to the line charts of a table. `x` is an instant axis for a column of instants, a wall
 * axis for a column of date-times without a zone, and a date axis for a column of dates.
 */
export type TableChart = { x: TimeScaleAxis; lines: TableLine[] };

/**
 * Returns the x of a cell of the x column, in epoch milliseconds. ECharts positions a point by its
 * epoch milliseconds, so two instants in the same millisecond have the same x. A date, or a
 * date-time without a zone, has no instant, so `toZonelessX` computes its x. Returns null for a
 * null cell.
 */
function xOf(cell: Cell | undefined): number | null {
  if (cell instanceof Temporal.Instant) {
    return cell.epochMilliseconds;
  }

  return cell instanceof Temporal.PlainDateTime || cell instanceof Temporal.PlainDate
    ? toZonelessX(cell)
    : null;
}

/** Returns the axis that runs from `from` to `to`, which are cells of the x column. */
function axisOf(from: Cell | undefined, to: Cell | undefined): TimeScaleAxis | null {
  if (from instanceof Temporal.Instant && to instanceof Temporal.Instant) {
    // Truncates each end to whole milliseconds, so the axis starts at the first point's x and ends
    // at the last point's.
    return {
      kind: "instant",
      from: Temporal.Instant.fromEpochMilliseconds(from.epochMilliseconds),
      to: Temporal.Instant.fromEpochMilliseconds(to.epochMilliseconds),
    };
  }

  if (from instanceof Temporal.PlainDateTime && to instanceof Temporal.PlainDateTime) {
    return { kind: "wall", from, to };
  }

  return from instanceof Temporal.PlainDate && to instanceof Temporal.PlainDate
    ? { kind: "date", from, to }
    : null;
}

/**
 * Returns the x axis and one line for each of the first ten `number` or `integer` columns, with
 * the rows sorted by x. The x column is the first `timestamp`, `datetime`, or `date` column. Each
 * line's unit is its column's unit, and a column without a unit, such as a count, charts in whole
 * numbers. A null value breaks its line. The rows need sorting because a SQL statement without
 * `ORDER BY` returns them in any order.
 *
 * Returns null for a table that can't be charted as lines over time:
 *
 * - it has no time column or no number column;
 * - fewer than two rows have an x value;
 * - two rows have the same x value, such as one night's rows for two event types. A line would join
 *   values that belong to different series.
 */
export function buildTableChart(columns: TableColumn[], rows: Cell[][]): TableChart | null {
  const xIndex = columns.findIndex(
    ({ kind }) => kind === "timestamp" || kind === "datetime" || kind === "date",
  );
  const numbers = columns
    .flatMap(({ label, kind, unit }, index) =>
      kind === "number" || kind === "integer" ? [{ label, unit: unit ?? NO_UNIT, index }] : [],
    )
    .slice(0, CHARTED_COLUMNS);

  if (xIndex === -1 || numbers.length === 0) {
    return null;
  }

  const sorted = rows
    .flatMap((row) => {
      const x = xOf(row[xIndex]);

      return x === null ? [] : [{ x, row }];
    })
    .toSorted((a, b) => a.x - b.x);
  const repeats = sorted.some(({ x }, index) => sorted[index - 1]?.x === x);
  const axis = axisOf(sorted.at(0)?.row[xIndex], sorted.at(-1)?.row[xIndex]);

  if (sorted.length < 2 || repeats || axis === null) {
    return null;
  }

  return {
    x: axis,
    lines: numbers.map(({ label, unit, index }) => ({
      column: label,
      unit,
      data: sorted.map(({ x, row }): [number, number | null] => [x, toNumberOrNull(row[index])]),
    })),
  };
}
