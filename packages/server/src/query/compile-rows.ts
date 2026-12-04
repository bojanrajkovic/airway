// Compiles the statement that lists the rows behind one group or one bucket of a builder query.
// docs/query.md (Bucket rows) describes the statement.
import pg from "pg";
import type { BucketSelection } from "@airway/contract/api/procedures";
import type { Cell } from "@airway/contract/api/query";
import { granularityOf } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import {
  bucketOf,
  CASTS,
  columnOf,
  createBinder,
  datasetOf,
  expression,
  rowCondition,
  withUnits,
  type CompileOptions,
  type OutputColumn,
} from "./compile.ts";
import type { NightRange } from "./nights.ts";
import type { Statement } from "./run.ts";

/** A bucket lists at most this many rows. */
export const ROW_LIMIT = 100;

export type CompiledRows = {
  /**
   * Returns up to one row more than `ROW_LIMIT`, oldest first. Each row has one value per
   * registry column.
   */
  statement: Statement;
  /** Lists the registry columns of a row, in order. */
  columns: OutputColumn[];
};

/**
 * Returns the nights that can hold a bucket's rows. The statement still compares each row's
 * bucket, so these nights only keep Postgres from reading the whole range.
 */
function bucketNights(
  bucket: Temporal.Instant | Temporal.PlainDate,
  step: Granularity,
  zone: string,
): NightRange {
  if (bucket instanceof Temporal.Instant) {
    // A night runs from noon to noon, so an instant is in the night of its date or the one before.
    const date = bucket.toZonedDateTimeISO(zone).toPlainDate();

    return { from: date.subtract({ days: 1 }), to: date };
  }

  if (step === Granularity.Week) {
    return { from: bucket, to: bucket.add({ days: 6 }) };
  }

  return { from: bucket, to: step === Granularity.Month ? bucket.add({ days: 30 }) : bucket };
}

const later = (a: Temporal.PlainDate, b: Temporal.PlainDate): Temporal.PlainDate =>
  Temporal.PlainDate.compare(a, b) >= 0 ? a : b;
const earlier = (a: Temporal.PlainDate, b: Temporal.PlainDate): Temporal.PlainDate =>
  Temporal.PlainDate.compare(a, b) <= 0 ? a : b;

/** Returns the value that binds for a breakdown's cell. Postgres parses a time from its text. */
const bound = (cell: Cell): number | string | boolean | null =>
  cell === null || typeof cell !== "object" ? cell : cell.toString();

/**
 * Compiles the statement that lists a group's rows. The rows pass the spec's filters, are in the
 * spec's night range, and have the group's value for each breakdown. With a `bucket`, the rows are
 * also in that time bucket of the spec's series. Every value is a bound parameter.
 */
export function compileRows(
  { spec, bucket, breakdowns }: BucketSelection,
  { zone, nights }: CompileOptions,
): CompiledRows {
  const dataset = datasetOf(spec);
  const binder = createBinder(zone);
  const step = granularityOf(dataset, {
    nights: { from: nights.from.toString(), to: nights.to.toString() },
    granularity: spec.granularity,
  });
  const inBucket = bucket !== undefined && step !== undefined;
  const narrowed = inBucket ? bucketNights(bucket, step, zone) : nights;
  const range = {
    from: later(nights.from, narrowed.from),
    to: earlier(nights.to, narrowed.to),
  };

  const hasInstant = dataset.columns.some(({ name }) => name === "ts");
  const selected = dataset.columns.map((column) => expression(column, binder));
  const conditions = [
    rowCondition({ dataset, spec, nights: range }, binder),
    ...(inBucket
      ? [
          `${bucketOf(step, binder)} = ${binder.bind(
            bucket.toString(),
            bucket instanceof Temporal.Instant ? "timestamptz" : "date",
          )}`,
        ]
      : []),
    ...spec.breakdowns.map((name, index) => {
      const column = columnOf(dataset, name);

      return `${expression(column, binder)} is not distinct from ${binder.bind(
        bound(breakdowns[index] ?? null),
        CASTS[column.kind],
      )}`;
    }),
  ];

  const text = [
    `select ${selected.join(", ")}`,
    `from ${pg.escapeIdentifier(dataset.name)}`,
    `where ${conditions.join("\n  and ")}`,
    `order by ${hasInstant ? "ts" : "night"}`,
    `limit ${binder.bind(ROW_LIMIT + 1, "int4")}`,
  ].join("\n");

  const columns = dataset.columns.map((column) =>
    withUnits(dataset, column, { key: column.name, label: column.name, kind: column.kind }),
  );

  return { statement: { text, values: binder.values }, columns };
}
