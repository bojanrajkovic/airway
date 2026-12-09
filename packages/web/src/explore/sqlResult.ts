import type { Cell } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { SummaryStep } from "@airway/contract/api/summary";
import type { ColumnUnit } from "@airway/contract/registry/units";
import type { TimeAxis } from "../charts/axes.ts";
import type { TableColumn } from "../ui/ResultTable.tsx";
import { numberOrNull } from "./chartSeries.ts";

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
 * Resolves to one number column's line. `column` is the column's name, and `data` has one point
 * per charted row.
 */
export type SqlLine<Point> = { column: string; unit: ColumnUnit; data: Point[] };

/**
 * Resolves to what the SQL view charts. For a `date` x column, `x` is a night axis with one
 * category per row, and each point is a value. For a `timestamptz` or `timestamp` x column, `x` is
 * a time axis, and each point is `[epochMilliseconds, value]`.
 */
export type SqlChart =
  | { x: Extract<TimeAxis, { kind: "night" }>; lines: SqlLine<number | null>[] }
  | { x: Extract<TimeAxis, { kind: "instant" }>; lines: SqlLine<[number, number | null]>[] };

type Positioned<X> = { x: X; row: Cell[] };

/**
 * Returns the rows that have an x value, sorted by x. Returns null when fewer than two rows have
 * an x value, or when two rows have the same x value.
 */
function ordered<X>(
  rows: Cell[][],
  xOf: (row: Cell[]) => X | null,
  compare: (a: X, b: X) => number,
): Positioned<X>[] | null {
  const sorted = rows
    .flatMap((row): Positioned<X>[] => {
      const x = xOf(row);

      return x === null ? [] : [{ x, row }];
    })
    .toSorted((a, b) => compare(a.x, b.x));
  const repeats = sorted.some(
    ({ x }, index) => index > 0 && compare(sorted[index - 1]?.x ?? x, x) === 0,
  );

  return sorted.length < 2 || repeats ? null : sorted;
}

/**
 * Returns the x axis and one line for each of the first ten number columns, with the rows sorted
 * by x. The x column is the first `timestamptz`, `timestamp`, or `date` column. A `timestamp` has
 * no zone, so the function reads it as wall time in `zone`. A null value breaks its line.
 *
 * Returns null for a result that can't be charted as lines over time:
 *
 * - it has no time column or no number column;
 * - fewer than two rows have an x value;
 * - two rows have the same x value, such as two rows for one night.
 */
export function sqlChart(result: SqlResult, zone: string): SqlChart | null {
  const xIndex = result.columns.findIndex(
    ({ kind }) => kind === "timestamp" || kind === "datetime" || kind === "date",
  );
  const numbers = result.columns
    .flatMap(({ name, kind }, index) => (kind === "number" ? [{ name, index }] : []))
    .slice(0, CHARTED_COLUMNS);

  if (xIndex === -1 || numbers.length === 0) {
    return null;
  }

  const lines = <X, Point>(
    rows: Positioned<X>[],
    point: (x: X, value: number | null) => Point,
  ): SqlLine<Point>[] =>
    numbers.map(({ name, index }) => ({
      column: name,
      unit: numberUnit(result, index),
      data: rows.map(({ x, row }) => point(x, numberOrNull(row[index]))),
    }));

  if (result.columns[xIndex]?.kind === "date") {
    const rows = ordered(
      result.rows,
      (row) => {
        const cell = row[xIndex];

        return cell instanceof Temporal.PlainDate ? cell : null;
      },
      (a, b) => Temporal.PlainDate.compare(a, b),
    );

    return rows === null
      ? null
      : {
          x: { kind: "night", step: SummaryStep.Night, buckets: rows.map(({ x }) => x) },
          lines: lines(rows, (_x, value) => value),
        };
  }

  const rows = ordered(
    result.rows,
    (row) => {
      const cell = row[xIndex];

      // ECharts positions a point by its epoch milliseconds, so x is in epoch milliseconds. Two
      // rows in the same millisecond have the same x.
      if (cell instanceof Temporal.PlainDateTime) {
        return cell.toZonedDateTime(zone).epochMilliseconds;
      }

      return cell instanceof Temporal.Instant ? cell.epochMilliseconds : null;
    },
    (a, b) => a - b,
  );
  const first = rows?.at(0);
  const last = rows?.at(-1);

  if (rows === null || first === undefined || last === undefined) {
    return null;
  }

  return {
    x: {
      kind: "instant",
      from: Temporal.Instant.fromEpochMilliseconds(first.x),
      to: Temporal.Instant.fromEpochMilliseconds(last.x),
    },
    lines: lines(rows, (x, value): [number, number | null] => [x, value]),
  };
}
