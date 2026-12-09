import type { Cell } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import type { ColumnUnit } from "@airway/contract/registry/units";
import { zonelessX, type TimeScaleAxis } from "../charts/axes.ts";
import type { TableColumn } from "../ui/ResultTable.tsx";
import { numberOrNull } from "../ui/lineSeries.ts";

/** The SQL view charts at most this many number columns. The table lists every column. */
const CHARTED_COLUMNS = 10;
const MAX_DECIMALS = 3;

// A double represents 15 significant decimal digits exactly.
const DOUBLE_DIGITS = 15;

/** Returns the fewest decimals needed to write `value` exactly, up to three. */
function decimalsOf(value: number): number {
  // Float arithmetic returns 0.1 + 0.2 as 0.30000000000000004. Rounding to 15 significant digits
  // makes that 0.3, which needs one decimal.
  const exact = Number(value.toPrecision(DOUBLE_DIGITS));

  for (let decimals = 0; decimals < MAX_DECIMALS; decimals += 1) {
    if (Number(exact.toFixed(decimals)) === exact) {
      return decimals;
    }
  }

  return MAX_DECIMALS;
}

/**
 * Returns the unit of the number column at `index`. A SQL result doesn't include units, so `unit`
 * is an empty string. `decimals` is the most that any of the column's finite values needs, up to
 * three.
 */
function numberUnit({ rows }: SqlResult, index: number): ColumnUnit {
  const decimals = rows.map((row) => {
    const value = numberOrNull(row[index]);

    return value === null ? 0 : decimalsOf(value);
  });

  return { unit: "", decimals: Math.max(0, ...decimals) };
}

/**
 * Returns a SQL result's columns for `ResultTable`. Each number column has the unit that
 * `numberUnit` returns, so the table rounds all of the column's values to that unit's decimals.
 */
export function sqlColumns(result: SqlResult): TableColumn[] {
  return result.columns.map(({ name, kind }, index) => ({
    key: `c${String(index)}`,
    label: name,
    kind,
    ...(kind === "number" ? { unit: numberUnit(result, index) } : {}),
  }));
}

/**
 * Resolves to one number column's line. `column` is the column's name, and `data` has one
 * `[x, value]` point per charted row, with x in epoch milliseconds.
 */
export type SqlLine = { column: string; unit: ColumnUnit; data: [number, number | null][] };

/**
 * Resolves to what the SQL view charts. `x` is an instant axis for a `timestamptz` x column, a
 * wall axis for a `timestamp` x column, and a date axis for a `date` x column.
 */
export type SqlChart = { x: TimeScaleAxis; lines: SqlLine[] };

/**
 * Returns the x of a cell of the x column, in epoch milliseconds. ECharts positions a point by its
 * epoch milliseconds, so two instants in the same millisecond have the same x. A `timestamp` or a
 * `date` has no zone, so `zonelessX` computes its x. Returns null for a null cell.
 */
function xOf(cell: Cell | undefined): number | null {
  if (cell instanceof Temporal.Instant) {
    return cell.epochMilliseconds;
  }

  return cell instanceof Temporal.PlainDateTime || cell instanceof Temporal.PlainDate
    ? zonelessX(cell)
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
 * Returns the x axis and one line for each of the first ten number columns, with the rows sorted
 * by x. The x column is the first `timestamptz`, `timestamp`, or `date` column. A null value breaks
 * its line.
 *
 * Returns null for a result that can't be charted as lines over time:
 *
 * - it has no time column or no number column;
 * - fewer than two rows have an x value;
 * - two rows have the same x value, such as two rows for one night.
 */
export function sqlChart(result: SqlResult): SqlChart | null {
  const xIndex = result.columns.findIndex(
    ({ kind }) => kind === "timestamp" || kind === "datetime" || kind === "date",
  );
  const numbers = result.columns
    .flatMap(({ name, kind }, index) => (kind === "number" ? [{ name, index }] : []))
    .slice(0, CHARTED_COLUMNS);

  if (xIndex === -1 || numbers.length === 0) {
    return null;
  }

  const rows = result.rows
    .flatMap((row) => {
      const x = xOf(row[xIndex]);

      return x === null ? [] : [{ x, row }];
    })
    .toSorted((a, b) => a.x - b.x);
  const repeats = rows.some(({ x }, index) => rows[index - 1]?.x === x);
  const axis = axisOf(rows.at(0)?.row[xIndex], rows.at(-1)?.row[xIndex]);

  if (rows.length < 2 || repeats || axis === null) {
    return null;
  }

  return {
    x: axis,
    lines: numbers.map(({ name, index }) => ({
      column: name,
      unit: numberUnit(result, index),
      data: rows.map(({ x, row }): [number, number | null] => [x, numberOrNull(row[index])]),
    })),
  };
}
