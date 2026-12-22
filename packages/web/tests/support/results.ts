import type { BucketRows } from "@airway/contract/api/procedures";
import type { Cell, QueryResult, ResultColumn, SeriesRow } from "@airway/contract/api/query";
import {
  calculationKind,
  calculationLabel,
  CalculationOp,
  granularityOf,
  parseSpec,
  type QuerySpec,
} from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import type { Dataset } from "@airway/contract/registry/define";
import { COLUMN_UNITS } from "@airway/contract/registry/signals";
import { displayUnit, type ColumnUnit } from "@airway/contract/registry/units";
import type { Marker } from "../../src/charts/markers.ts";

/**
 * Returns the parsed spec for `input`, with every default filled in. Throws on an invalid spec.
 * `input` is the spec as plain JSON, with strings in place of the contract's enums.
 */
export const querySpec = (input: unknown): QuerySpec => parseSpec(input)._unsafeUnwrap();

const datasetOf = (spec: QuerySpec): Dataset =>
  DATASETS.find(({ name }) => name === spec.dataset) ?? DATASETS[0];

/** Returns a metric column's display unit, which the server sets on its result columns. */
function unitOf(dataset: Dataset, name: string): ColumnUnit | undefined {
  const column = dataset.columns.find((one) => one.name === name);

  if (column?.role !== "metric") {
    return undefined;
  }

  if (column.unit !== "from_header") {
    return column.unit;
  }

  const stored = COLUMN_UNITS.find(
    ({ dataset: table, column_name }) => table === dataset.name && column_name === name,
  );

  return stored === undefined ? undefined : displayUnit(stored);
}

/** Returns the result columns for `spec`: its breakdowns, then its calculations. */
export function resultColumns(spec: QuerySpec): ResultColumn[] {
  const dataset = datasetOf(spec);
  const breakdowns = spec.breakdowns.map((name, index): ResultColumn => {
    const kind = dataset.columns.find((column) => column.name === name)?.kind ?? "integer";

    return { key: `b${String(index)}`, label: name, kind };
  });
  const calculations = spec.calculations.map((calculation, index): ResultColumn => {
    const unit =
      calculation.op === CalculationOp.Count || calculation.op === CalculationOp.CountDistinct
        ? undefined
        : unitOf(dataset, calculation.column);

    return {
      key: `c${String(index)}`,
      label: calculationLabel(calculation),
      kind: calculationKind(dataset, calculation),
      ...(unit === undefined ? {} : { unit }),
    };
  });

  return [...breakdowns, ...calculations];
}

/**
 * Describes one synthetic group: its breakdown values, its totals, and its values in each bucket.
 * `values` returns null for a bucket without dataset rows, and `queryResult` leaves that bucket
 * out of the series.
 */
export type GroupFill = {
  breakdowns: Cell[];
  totals: Cell[];
  values: (bucket: Temporal.Instant | Temporal.PlainDate, index: number) => Cell[] | null;
};

/**
 * Describes a synthetic result: the nights in its range, its groups in rank order, the buckets
 * passed to `GroupFill.values`, and whether the result is truncated.
 */
export type ResultFill = {
  nights: QueryResult["nights"];
  groups: GroupFill[];
  buckets?: (Temporal.Instant | Temporal.PlainDate)[];
  truncated?: boolean;
};

/**
 * Returns a synthetic `QueryResult` for `spec`, in the shape that `query.run` returns. Each entry
 * of `groups` becomes a group, ranked in list order. When the spec has a granularity, the series
 * has one row per group per bucket, minus the buckets where that group's `values` returns null.
 */
export function queryResult(
  spec: QuerySpec,
  { nights, groups, buckets = [], truncated = false }: ResultFill,
): QueryResult {
  const granularity = granularityOf(datasetOf(spec), spec);
  const rows = groups.flatMap(({ values }, index) =>
    buckets.flatMap((bucket, bucketIndex): SeriesRow[] => {
      const cells = values(bucket, bucketIndex);

      return cells === null ? [] : [{ bucket, group: index + 1, values: cells }];
    }),
  );

  return {
    columns: resultColumns(spec),
    nights,
    groups: groups.map(({ breakdowns, totals }, index) => ({
      rank: index + 1,
      breakdowns,
      totals,
    })),
    ...(granularity === undefined ? {} : { series: { granularity, rows } }),
    truncated,
  };
}

/** Returns the first night of each week from the Monday of `from`'s week through `to`. */
export function weeks(from: Temporal.PlainDate, to: Temporal.PlainDate): Temporal.PlainDate[] {
  const starts: Temporal.PlainDate[] = [];

  for (
    let week = from.subtract({ days: from.dayOfWeek - 1 });
    Temporal.PlainDate.compare(week, to) <= 0;
    week = week.add({ weeks: 1 })
  ) {
    starts.push(week);
  }

  return starts;
}

/** The synthetic range that the explorer's stories show: 90 nights that end on Dec 2, 2026. */
export const STORY_NIGHTS = {
  from: Temporal.PlainDate.from("2026-09-04"),
  to: Temporal.PlainDate.from("2026-12-02"),
};

/** A synthetic settings change and note in `STORY_NIGHTS`. */
export const STORY_MARKERS: Marker[] = [
  { kind: "settings", night: Temporal.PlainDate.from("2026-10-05"), label: "EPR 3 → 2" },
  { kind: "note", night: Temporal.PlainDate.from("2026-11-19"), label: "Robin had a cold" },
];

/** Resolves to a synthetic query result and its spec. */
export type SpecResult = { spec: QuerySpec; result: QueryResult };

/** Returns a synthetic value that rises and falls around `base` across the buckets. */
const wave = (base: number, index: number, phase: number): number =>
  Math.max(0, Math.round(base * (1 + 0.4 * Math.sin(index / 2 + phase)) * 10) / 10);

/**
 * Returns a synthetic weekly query and its result, which count events by type and take the P95 of
 * their duration over `STORY_NIGHTS`. Unclassified apneas skip every other week, so their P95
 * line has gaps.
 */
export function eventsByType(): SpecResult {
  const spec = querySpec({
    v: 1,
    dataset: "events",
    nights: { from: "2026-09-04", to: "2026-12-02" },
    calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
    breakdowns: ["type"],
    granularity: "week",
  });
  const types = [
    { type: "obstructive_apnea", count: 318, p95: 21.4 },
    { type: "central_apnea", count: 97, p95: 16.2 },
    { type: "unclassified_apnea", count: 12, p95: 13 },
  ];
  const weekCount = weeks(STORY_NIGHTS.from, STORY_NIGHTS.to).length;

  return {
    spec,
    result: queryResult(spec, {
      nights: STORY_NIGHTS,
      buckets: weeks(STORY_NIGHTS.from, STORY_NIGHTS.to),
      groups: types.map(({ type, count, p95 }, rank) => ({
        breakdowns: [type],
        totals: [count, p95],
        values: (_, index) =>
          rank === 2 && index % 2 === 1
            ? null
            : [Math.round(wave(count / weekCount, index, rank)), wave(p95, index, rank + 1)],
      })),
    }),
  };
}

/**
 * Returns a synthetic weekly query and its result, which count events by hour of night over
 * `STORY_NIGHTS`. The result has twelve groups, from 23:00 with the most events to 20:00 with the
 * fewest.
 */
export function eventsByHour(): SpecResult {
  const spec = querySpec({
    v: 1,
    dataset: "events",
    nights: { from: "2026-09-04", to: "2026-12-02" },
    breakdowns: ["hour_of_night"],
    granularity: "week",
  });
  const hours = [23, 0, 1, 22, 2, 3, 4, 5, 21, 6, 7, 20];

  return {
    spec,
    result: queryResult(spec, {
      nights: STORY_NIGHTS,
      buckets: weeks(STORY_NIGHTS.from, STORY_NIGHTS.to),
      groups: hours.map((hour, rank) => ({
        breakdowns: [hour],
        totals: [120 - rank * 9],
        values: (_, index) => [Math.round(wave(9 - rank * 0.7, index, rank))],
      })),
    }),
  };
}

/**
 * Returns `count` synthetic `query.rows` rows of obstructive apneas in the events dataset, 7
 * minutes apart from 23:00 on `night` in New York. `truncated` sets whether the server left more
 * rows out.
 */
export function eventRows(night: Temporal.PlainDate, count: number, truncated = false): BucketRows {
  const dataset = datasetOf(querySpec({ v: 1, dataset: "events", nights: { last: 1 } }));
  const start = night.toZonedDateTime({ timeZone: "America/New_York", plainTime: "23:00" });

  return {
    columns: dataset.columns.map(({ name, kind }) => {
      const unit = unitOf(dataset, name);

      return { key: name, label: name, kind, ...(unit === undefined ? {} : { unit }) };
    }),
    rows: Array.from({ length: count }, (_, index) => {
      const ts = start.add({ minutes: index * 7 }).toInstant();
      const hour = Math.floor((index * 7) / 60);

      // night, ts, session, hour_of_night, type, source, outside_mask_on, duration
      return {
        night,
        ts,
        values: [
          night,
          ts,
          1,
          (23 + hour) % 24,
          "obstructive_apnea",
          "resmed",
          false,
          10 + (index % 9),
        ],
      };
    }),
    truncated,
  };
}
