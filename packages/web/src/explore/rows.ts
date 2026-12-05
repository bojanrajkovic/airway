import type { BucketRows, BucketSelection } from "@airway/contract/api/procedures";
import type { QueryResult, ResultColumn } from "@airway/contract/api/query";
import { waveformLink } from "@airway/contract/api/waveform";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { Selection } from "./selection.ts";

/** Resolves to a column of the Rows panel and the index of its value in each row's `values`. */
export type RowColumn = { column: ResultColumn; at: number };

const LABELS: Partial<Record<string, string>> = { night: "Night", ts: "Time" };

/**
 * Returns the dataset's columns in the Rows panel's order: Night, Time, the columns that the query
 * breaks down by, calculates, and filters on, then the rest in the dataset's order.
 */
export function rowColumns(columns: ResultColumn[], spec: QuerySpec): RowColumn[] {
  const first = [
    "night",
    "ts",
    ...spec.breakdowns,
    ...spec.calculations.flatMap((calculation) =>
      "column" in calculation ? [calculation.column] : [],
    ),
    ...spec.filters.map(({ column }) => column),
  ];
  const rank = ({ column: { key } }: RowColumn): number => {
    const index = first.indexOf(key);

    return index === -1 ? first.length : index;
  };

  return columns
    .map((column, at) => {
      const label = LABELS[column.key];

      return { column: label === undefined ? column : { ...column, label }, at };
    })
    .toSorted((a, b) => rank(a) - rank(b));
}

const HALF_WINDOW = { seconds: 150 };
const NOON = Temporal.PlainTime.from("12:00");

/**
 * Returns the waveform viewer's link for a row. The link covers 5 minutes centered on the row's
 * `ts`. When `ts` is null, it covers the night from noon to noon in `zone`.
 */
export function rowLink(
  { night, ts }: Pick<BucketRows["rows"][number], "night" | "ts">,
  zone: string,
): string {
  const noon = (date: Temporal.PlainDate): Temporal.Instant =>
    date.toZonedDateTime({ timeZone: zone, plainTime: NOON }).toInstant();

  return waveformLink(
    ts === null
      ? { night, from: noon(night), to: noon(night.add({ days: 1 })) }
      : { night, from: ts.subtract(HALF_WINDOW), to: ts.add(HALF_WINDOW) },
  );
}

/**
 * Returns the `query.rows` input for a selection. The input's spec replaces its nights and
 * `auto` step with the result's, because `{"last": n}` and `auto` can pick other nights or another
 * step later.
 */
export function rowsSelection(
  spec: QuerySpec,
  { nights, series }: Pick<QueryResult, "nights" | "series">,
  { group, bucket }: Selection,
): BucketSelection {
  return {
    spec: {
      ...spec,
      nights: { from: nights.from.toString(), to: nights.to.toString() },
      ...(series === undefined ? {} : { granularity: series.granularity }),
    },
    // Only calculations return wall times, so a breakdown value never takes this branch.
    breakdowns: group.breakdowns.map((value) =>
      value instanceof Temporal.PlainDateTime || value instanceof Temporal.PlainTime
        ? value.toString()
        : value,
    ),
    ...(bucket === null ? {} : { bucket }),
  };
}
