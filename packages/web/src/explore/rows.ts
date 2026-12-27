import type { BucketRows, BucketSelection } from "@airway/contract/api/procedures";
import type { Cell, QueryResult, ResultColumn } from "@airway/contract/api/query";
import { buildWaveformLink } from "@airway/contract/api/waveform";
import { listFilters } from "@airway/contract/query/condition";
import type { QuerySpec } from "@airway/contract/query/spec";
import type { Selection } from "./selection.ts";

/** Resolves to a column of the Rows panel and the index of its value in each row's `values`. */
type RowColumn = { column: ResultColumn; at: number };

const LABELS: Partial<Record<string, string>> = { night: "Night", ts: "Time" };

/**
 * Returns the dataset's columns in the Rows panel's order: Night, Time, the columns that the query
 * breaks down by, calculates, and filters on, then the rest in the dataset's order. `values` lists
 * each row's values. The function leaves out a breakdown column that has the same value in every
 * row, because the panel's heading already shows the selected group.
 */
export function buildRowColumns(
  columns: ResultColumn[],
  spec: QuerySpec,
  values: readonly Cell[][],
): RowColumn[] {
  const first = [
    "night",
    "ts",
    ...spec.breakdowns,
    ...spec.calculations.flatMap((calculation) =>
      "column" in calculation ? [calculation.column] : [],
    ),
    ...listFilters(spec.where).map(({ column }) => column),
  ];
  const getRank = ({ column: { key } }: RowColumn): number => {
    const index = first.indexOf(key);

    return index === -1 ? first.length : index;
  };

  const isRepeat = ({ column: { key }, at }: RowColumn): boolean =>
    spec.breakdowns.includes(key) &&
    LABELS[key] === undefined &&
    values.length > 0 &&
    values.every((row) => row[at] === values[0]?.[at]);

  return columns
    .map((column, at) => {
      const label = LABELS[column.key];

      return { column: label === undefined ? column : { ...column, label }, at };
    })
    .filter((column) => !isRepeat(column))
    .toSorted((a, b) => getRank(a) - getRank(b));
}

const HALF_WINDOW = { seconds: 150 };
const NOON = Temporal.PlainTime.from("12:00");

/**
 * Returns the waveform viewer's link for a row. The link covers 5 minutes centered on the row's
 * `ts`. When `ts` is null, it covers the night from noon to noon in `zone`. Returns undefined for the
 * `nights` row of a night without detail files, because the viewer reads those files.
 */
export function buildRowLink(
  { night, ts, values }: BucketRows["rows"][number],
  columns: readonly ResultColumn[],
  zone: string,
): string | undefined {
  if (values[columns.findIndex(({ key }) => key === "has_details")] === false) {
    return undefined;
  }

  const toNoon = (date: Temporal.PlainDate): Temporal.Instant =>
    date.toZonedDateTime({ timeZone: zone, plainTime: NOON }).toInstant();

  return buildWaveformLink(
    ts === null
      ? { night, from: toNoon(night), to: toNoon(night.add({ days: 1 })) }
      : { night, from: ts.subtract(HALF_WINDOW), to: ts.add(HALF_WINDOW) },
  );
}

/**
 * Returns the `query.rows` input for a selection. The input's spec replaces its nights and
 * `auto` step with the result's, because `{"last": n}` and `auto` can pick other nights or another
 * step later.
 */
export function buildRowsSelection(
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
    breakdowns: group.breakdowns,
    ...(bucket === null ? {} : { bucket }),
  };
}
