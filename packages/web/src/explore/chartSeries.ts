import type { Group, QueryResult, ResultColumn, SeriesRow } from "@airway/contract/api/query";
import { SUMMARY_STEPS, SummaryStep } from "@airway/contract/api/summary";
import { CalculationOp, STEP_SECONDS, type QuerySpec } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import type { TimeAxis } from "../charts/axes.ts";
import { getBucketStart } from "../charts/markers.ts";
import { toNumberOrNull } from "../components/lineSeries.ts";

/** Caps the groups that each chart draws. The table lists every group. */
const CHARTED_GROUPS = 10;

// A bucket without rows has a count or sum of 0, and a null value for any other calculation.
const ZERO_WHEN_EMPTY = new Set<CalculationOp>([
  CalculationOp.Count,
  CalculationOp.CountDistinct,
  CalculationOp.Sum,
]);

const STEP_LENGTH = {
  [SummaryStep.Night]: { days: 1 },
  [SummaryStep.Week]: { weeks: 1 },
  [SummaryStep.Month]: { months: 1 },
} as const;

const NOON = Temporal.PlainTime.from("12:00");

/**
 * Resolves to one group's line, with its values in bucket order. `filled` contains the indexes
 * of `data` where the group has no row and `buildChartSeries` writes 0.
 */
type GroupLine<Point> = { group: Group; data: Point[]; filled: ReadonlySet<number> };

/**
 * Resolves to what the explorer draws for one calculation. `lines` has a line per group. `time`
 * marks a calculation that returns a time or a date, which only the table shows.
 */
type CalculationLines<Point> =
  | { kind: "lines"; column: ResultColumn; lines: GroupLine<Point>[] }
  | { kind: "time"; column: ResultColumn };

type Pivot<Axis, Point> = {
  /** `granularity` is the query's step, which sets the width of each bucket. */
  granularity: Granularity;
  x: Axis;
  /** `groups` lists the result's groups in rank order. */
  groups: Group[];
  calculations: CalculationLines<Point>[];
  /** Each chart draws the first `charted` lines. `total` is the number of groups. */
  charted: number;
  total: number;
};

/**
 * Resolves to a result's series pivoted into chart lines. With a night, week, or month step, the
 * x axis is a category axis with one value per bucket. With a shorter step, the x axis is a time
 * axis, and each point is `[epochMilliseconds, value]`.
 */
export type ResultChart =
  | Pivot<Extract<TimeAxis, { kind: "night" }>, number | null>
  | Pivot<Extract<TimeAxis, { kind: "instant" }>, [number, number | null]>;

/** Returns the first night of each `step` bucket, from the bucket that holds `from` through `to`. */
function listNightBuckets(
  { from, to }: QueryResult["nights"],
  step: SummaryStep,
): Temporal.PlainDate[] {
  const buckets: Temporal.PlainDate[] = [];

  for (
    let start = getBucketStart(from, step);
    Temporal.PlainDate.compare(start, to) <= 0;
    start = start.add(STEP_LENGTH[step])
  ) {
    buckets.push(start);
  }

  return buckets;
}

/**
 * Returns a group's points on a time axis. When the bucket after a point is missing, it adds a null
 * point one step later, so the line breaks across the empty buckets.
 */
function buildInstantPoints(
  rows: SeriesRow[],
  calculation: number,
  stepMs: number,
): [number, number | null][] {
  // A step shorter than a night buckets by instant, so every row passes the check.
  const points = rows.flatMap(({ bucket, values }): [number, number | null][] =>
    bucket instanceof Temporal.Instant
      ? [[bucket.epochMilliseconds, toNumberOrNull(values[calculation])]]
      : [],
  );

  return points.flatMap((point, index): [number, number | null][] => {
    const next = points[index + 1];
    const gap = next !== undefined && next[0] - point[0] > stepMs;

    return gap ? [point, [point[0] + stepMs, null]] : [point];
  });
}

/**
 * Returns the x axis of the charts for a result that covers `nights` with a step of `granularity`.
 * A night, week, or month axis lists every bucket from the first night to the last. A shorter
 * step's axis runs from noon on the first night to noon after the last, in `zone`.
 */
export function buildResultAxis(
  nights: QueryResult["nights"],
  granularity: Granularity,
  zone: string,
): ResultChart["x"] {
  const step = SUMMARY_STEPS[granularity];
  const toNoon = (night: Temporal.PlainDate): Temporal.Instant =>
    night.toZonedDateTime({ timeZone: zone, plainTime: NOON }).toInstant();

  return step === undefined
    ? { kind: "instant", from: toNoon(nights.from), to: toNoon(nights.to.add({ days: 1 })) }
    : { kind: "night", step, buckets: listNightBuckets(nights, step) };
}

/**
 * Pivots a query result into one line per group, in rank order, for each calculation. Each chart
 * draws the first `charted` lines. Returns null for a result without a series. `buildResultAxis`
 * returns the x axis.
 *
 * - On a night, week, or month axis, a bucket without a row is 0 for COUNT, COUNT_DISTINCT, and
 *   SUM. For other calculations it's null, and the line breaks there.
 * - On a shorter step's axis, the line breaks across buckets without a row.
 * - A calculation that returns a time or a date has `kind: "time"` in place of lines.
 */
export function buildChartSeries(
  result: QueryResult,
  spec: QuerySpec,
  zone: string,
): ResultChart | null {
  if (result.series === undefined) {
    return null;
  }

  const groups = result.groups.toSorted((a, b) => a.rank - b.rank);
  const rowsOf = Map.groupBy(result.series.rows, ({ group }) => group);
  const columns = result.columns.filter(({ key }) => key.startsWith("c"));
  const counts = { charted: Math.min(groups.length, CHARTED_GROUPS), total: groups.length };
  const isTime = (column: ResultColumn): boolean =>
    column.kind === "timestamp" || column.kind === "date";
  const x = buildResultAxis(result.nights, result.series.granularity, zone);

  if (x.kind === "instant") {
    const stepMs = STEP_SECONDS[result.series.granularity] * 1000;

    return {
      granularity: result.series.granularity,
      groups,
      x,
      calculations: columns.map((column, calculation) =>
        isTime(column)
          ? { kind: "time", column }
          : {
              kind: "lines",
              column,
              lines: groups.map((group) => ({
                group,
                data: buildInstantPoints(rowsOf.get(group.rank) ?? [], calculation, stepMs),
                // On a time axis, the line breaks across empty buckets, so `filled` is empty.
                filled: new Set(),
              })),
            },
      ),
      ...counts,
    };
  }

  const { buckets } = x;

  return {
    granularity: result.series.granularity,
    groups,
    x,
    calculations: columns.map((column, calculation) => {
      if (isTime(column)) {
        return { kind: "time", column };
      }

      const op = spec.calculations[calculation]?.op;
      const empty = op !== undefined && ZERO_WHEN_EMPTY.has(op) ? 0 : null;

      return {
        kind: "lines",
        column,
        lines: groups.map((group) => {
          const byBucket = new Map(
            (rowsOf.get(group.rank) ?? []).map((row) => [row.bucket.toString(), row.values]),
          );

          const filled = new Set<number>();

          return {
            group,
            data: buckets.map((bucket, index) => {
              const values = byBucket.get(bucket.toString());

              if (values === undefined && empty !== null) {
                filled.add(index);
              }

              return values === undefined ? empty : toNumberOrNull(values[calculation]);
            }),
            filled,
          };
        }),
      };
    }),
    ...counts,
  };
}
