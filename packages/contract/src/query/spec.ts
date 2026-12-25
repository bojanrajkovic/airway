import { z } from "zod";
import { isOneOf, valuesOf } from "../enum.ts";
import { DATASETS } from "../registry/datasets.ts";
import {
  Comparison,
  Granularity,
  Membership,
  NullCheck,
  operationsFor,
  type Column,
  type Dataset,
} from "../registry/define.ts";
import { buildGroup, listFilters, readGroup, type Condition, type GroupWord } from "./condition.ts";

/** Lists the directions that a query can order its results in. */
export enum SortOrder {
  Ascending = "ascending",
  Descending = "descending",
}

/**
 * Sets the most nights that a query can cover at each step: a night, a week, a fortnight, a
 * month, a quarter, a year, and then ten years. A fine step over a long range would be millions of
 * buckets.
 * We picked these round spans by hand. They limit what a spec may ask for, and `auto` then picks
 * a step within them.
 */
export const MAX_NIGHTS: Record<Granularity, number> = {
  [Granularity.TwoSeconds]: 1,
  [Granularity.ThirtySeconds]: 7,
  [Granularity.OneMinute]: 14,
  [Granularity.FiveMinutes]: 31,
  [Granularity.FifteenMinutes]: 92,
  [Granularity.OneHour]: 366,
  [Granularity.Night]: 3660,
  [Granularity.Week]: 3660,
  [Granularity.Month]: 3660,
};

/** A query covers the most recent n nights, or the nights between two dates, both included. */
export type Nights = { last: number } | { from: string; to: string };

/** Returns the number of nights that a range covers. */
export function countNights(nights: Nights): number {
  return "last" in nights
    ? nights.last
    : Temporal.PlainDate.from(nights.from).until(nights.to).days + 1;
}

/**
 * Returns the steps a dataset allows, which are its grain and every longer step. Given a night
 * range, it returns only the steps that can cover that many nights.
 */
export function granularitiesFor(dataset: Dataset, nights?: Nights): readonly Granularity[] {
  const all = valuesOf(Granularity);
  const steps = all.slice(all.indexOf(dataset.grain));

  return nights === undefined
    ? steps
    : steps.filter((step) => countNights(nights) <= MAX_NIGHTS[step]);
}

/** Lists the calculations that a query can run on a column. */
export enum CalculationOp {
  Count = "COUNT",
  CountDistinct = "COUNT_DISTINCT",
  Sum = "SUM",
  Avg = "AVG",
  P001 = "P001",
  P01 = "P01",
  P05 = "P05",
  P10 = "P10",
  P20 = "P20",
  P25 = "P25",
  P50 = "P50",
  P75 = "P75",
  P80 = "P80",
  P90 = "P90",
  P95 = "P95",
  P99 = "P99",
  P999 = "P999",
  Min = "MIN",
  Max = "MAX",
}

const PERCENTILES = [
  CalculationOp.P001,
  CalculationOp.P01,
  CalculationOp.P05,
  CalculationOp.P10,
  CalculationOp.P20,
  CalculationOp.P25,
  CalculationOp.P50,
  CalculationOp.P75,
  CalculationOp.P80,
  CalculationOp.P90,
  CalculationOp.P95,
  CalculationOp.P99,
  CalculationOp.P999,
] as const;
// These take a metric column and return a number.
const NUMERIC = [CalculationOp.Sum, CalculationOp.Avg, ...PERCENTILES] as const;
// These take a number, integer, timestamp, or date column and return a value of the same kind.
const EXTREMES = [CalculationOp.Min, CalculationOp.Max] as const;

export const LIMITS = {
  calculations: 10,
  /** Caps the total number of filters in a query, including the filters in nested groups. */
  filters: 20,
  /** Caps how deep groups nest. `A and (B or (C and D))` has three levels. */
  levels: 3,
  breakdowns: 3,
  havings: 10,
  /** Caps the values in one `in` or `not-in` list. */
  list: 50,
  /** Caps the groups that a query returns. */
  limit: 1000,
  /** Caps the nights that a query covers at ten years. */
  nights: 3660,
} as const;
export const DEFAULT_LIMIT = 100;

const TIME = "expected a time with its offset, such as 2026-06-01T02:00:00-04:00";

function isInstant(text: string): boolean {
  try {
    Temporal.Instant.from(text);

    return true;
  } catch {
    return false;
  }
}

// We accept ISO timestamps with an offset, so a time never depends on the reader's time zone. We
// also reject a few forms that the ISO format allows, such as ten decimal places, because
// Temporal.Instant can't parse them.
export const instant = z.iso
  .datetime({ offset: true, error: TIME })
  .refine(isInstant, { error: TIME });
const date = z.iso.date();
// With `abort`, zod skips the checks on the whole range when either date is malformed. Those checks
// parse both dates, so a malformed date would make them throw.
const night = z.iso.date({ abort: true });

// When neither shape matches, zod reports only "Invalid input", so this message names both.
const nights = z
  .union(
    [
      z.strictObject({ last: z.int().min(1).max(LIMITS.nights) }),
      z.strictObject({ from: night, to: night }),
    ],
    {
      error: `expected {"last": 1 to ${LIMITS.nights.toFixed(0)}} or {"from", "to"} with two dates such as 2026-06-01`,
    },
  )
  .refine((range) => "last" in range || range.from <= range.to, {
    path: ["to"],
    error: "to must not be before from",
  })
  .refine((range) => countNights(range) <= LIMITS.nights, {
    path: ["to"],
    error: `a query covers at most ${LIMITS.nights.toFixed(0)} nights`,
  });

type Scalar = number | string | boolean;

function buildValueSchema(column: Column): z.ZodType<Scalar, Scalar> {
  switch (column.kind) {
    case "number": {
      return z.number();
    }

    case "integer": {
      return z.int();
    }

    case "boolean": {
      return z.boolean();
    }

    case "enum": {
      return z.enum(column.values);
    }

    case "timestamp": {
      return instant;
    }

    case "date": {
      return date;
    }
  }
}

/**
 * Builds the schema for a filter on one column. It has up to three shapes, picked by `op`:
 *
 * - a comparison (`=`, `>`, and so on) with one value
 * - a null check (`exists`, `does-not-exist`) with no value
 * - a list operation (`in`, `not-in`) with a list of values
 *
 * Each shape allows only the operations that `operationsFor` returns for the column, and the
 * values must have the column's type.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- zod infers this schema's type; writing it out would repeat the schema
function buildFilterSchema(column: Column) {
  const allowed = operationsFor(column);
  const keepAllowed = <Operation extends string>(operations: readonly Operation[]): Operation[] =>
    operations.filter((operation) => allowed.some((one) => one === operation));
  const name = z.literal(column.name);
  const value = buildValueSchema(column);

  const lists = keepAllowed(valuesOf(Membership));

  return z.discriminatedUnion("op", [
    z.strictObject({ column: name, op: z.enum(keepAllowed(valuesOf(Comparison))), value }),
    z.strictObject({ column: name, op: z.enum(NullCheck) }),
    // z.discriminatedUnion throws when an option's `op` enum is empty, so only columns with list
    // operations include this shape.
    ...(lists.length > 0
      ? [
          z.strictObject({
            column: name,
            op: z.enum(lists),
            value: z.array(value).min(1).max(LIMITS.list),
          }),
        ]
      : []),
  ]);
}

/**
 * Builds the schema for a condition, which is a filter, `{"and": [...]}`, or `{"or": [...]}`.
 *
 * A plain `z.union` of the three reports only "Invalid input". This schema picks one of the three
 * by its key instead, so an issue's path points to the field that has the
 * mistake, such as `where.and[1].or[0].op`.
 */
function buildConditionSchema(dataset: Dataset): z.ZodType<Condition, Condition> {
  const members = z.array(z.lazy(() => condition)).min(1);
  const filter = z.discriminatedUnion("column", mapNonEmpty(dataset.columns, buildFilterSchema));
  const and = z.strictObject({ and: members });
  const or = z.strictObject({ or: members });

  const pick = (input: unknown): z.ZodType<Condition> => {
    if (typeof input !== "object" || input === null) {
      return filter;
    }

    return "and" in input ? and : "or" in input ? or : filter;
  };

  const condition: z.ZodType<Condition, Condition> = z
    .custom<Condition>()
    .transform((input, context) => {
      const parsed = pick(input).safeParse(input);

      if (parsed.success) {
        return parsed.data;
      }

      for (const { path, message } of parsed.error.issues) {
        context.addIssue({ code: "custom", path, message });
      }

      return z.NEVER;
    });

  return condition;
}

const ORDERED_KINDS: readonly Column["kind"][] = ["number", "integer", "timestamp", "date"];
const namesOf = (columns: readonly Column[]): string[] => columns.map(({ name }) => name);

/** Returns the columns that a calculation can take, which is an empty list for COUNT. */
export function columnsFor({ columns }: Dataset, op: CalculationOp): string[] {
  if (op === CalculationOp.Count) {
    return [];
  }

  if (op === CalculationOp.CountDistinct) {
    return namesOf(columns);
  }

  return namesOf(
    isOneOf(EXTREMES, op)
      ? columns.filter(({ kind }) => ORDERED_KINDS.includes(kind))
      : columns.filter(({ role }) => role === "metric"),
  );
}

/**
 * Returns the names of the dataset's dimension and date columns, which are the columns that a query
 * can break down by. Almost every row has a different timestamp, so a timestamp column would put
 * each row in a group of its own.
 */
export function breakdownsFor({ columns }: Dataset): string[] {
  return namesOf(columns.filter(({ role, kind }) => role !== "metric" && kind !== "timestamp"));
}

/** Builds a schema that accepts one name from `breakdownsFor(dataset)` as a breakdown. */
// oxlint-disable-next-line typescript/explicit-function-return-type -- zod infers this schema's type; writing it out would repeat the schema
function buildBreakdownSchema(dataset: Dataset) {
  const timestamps = namesOf(dataset.columns.filter(({ kind }) => kind === "timestamp"));

  return z.enum(breakdownsFor(dataset), {
    // For any other wrong name, zod's default message lists the columns that the field allows.
    error: ({ input }) =>
      typeof input === "string" && timestamps.includes(input)
        ? `${input} is a timestamp column, and a breakdown by it would return one group per row. Set granularity to group the rows by time`
        : undefined,
  });
}

/**
 * Builds the schema for one calculation in a dataset. The schema has four shapes, picked by `op`,
 * and each shape lists the columns that `columnsFor` returns for its operations. COUNT takes no
 * column, and COUNT_DISTINCT takes any column. SUM, AVG, and the percentiles take a metric. MIN and
 * MAX take a column with an order.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- zod infers this schema's type; writing it out would repeat the schema
function buildCalculationSchema(dataset: Dataset) {
  return z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal(CalculationOp.Count) }),
    z.strictObject({
      op: z.literal(CalculationOp.CountDistinct),
      column: z.enum(columnsFor(dataset, CalculationOp.CountDistinct)),
    }),
    z.strictObject({ op: z.enum(NUMERIC), column: z.enum(columnsFor(dataset, CalculationOp.Sum)) }),
    z.strictObject({
      op: z.enum(EXTREMES),
      column: z.enum(columnsFor(dataset, CalculationOp.Min)),
    }),
  ]);
}

/** Resolves to the operation and the optional column that identify a calculation in an order or a having. */
export type CalculationReference = { op: CalculationOp; column?: string | undefined };

/** Labels a calculation for messages and column headings, such as `COUNT` or `P95(leak)`. */
export function formatCalculationLabel({ op, column }: CalculationReference): string {
  return column === undefined ? op : `${op}(${column})`;
}

/** Returns the kind of value a calculation produces. MIN and MAX produce their column's kind. */
export function getCalculationKind(
  dataset: Dataset,
  { op, column }: CalculationReference,
): "number" | "integer" | "timestamp" | "date" {
  if (op === CalculationOp.Count || op === CalculationOp.CountDistinct) {
    return "integer";
  }

  const kind = dataset.columns.find(({ name }) => name === column)?.kind;

  return kind === "integer" || kind === "timestamp" || kind === "date" ? kind : "number";
}

/** Maps each step to its length in seconds. A month counts as 30 days. */
export const STEP_SECONDS: Record<Granularity, number> = {
  [Granularity.TwoSeconds]: 2,
  [Granularity.ThirtySeconds]: 30,
  [Granularity.OneMinute]: 60,
  [Granularity.FiveMinutes]: 300,
  [Granularity.FifteenMinutes]: 900,
  [Granularity.OneHour]: 3600,
  [Granularity.Night]: 86_400,
  [Granularity.Week]: 7 * 86_400,
  [Granularity.Month]: 30 * 86_400,
};
/** `auto` puts at most this many buckets in one group, about as many as a chart can show. */
const AUTO_BUCKETS = 300;

/**
 * Returns the most buckets one group can have at a step. It counts every night as a full 24 hours,
 * noon to noon, though a real night has data only while the mask is on.
 */
const countBuckets = (nights: Nights, step: Granularity): number =>
  (countNights(nights) * STEP_SECONDS[Granularity.Night]) / STEP_SECONDS[step];

/** Describes the fields of a spec that decide how it's bucketed. */
type Bucketing = { nights: Nights; granularity?: Granularity | "auto" | undefined };

/**
 * Returns the step that a spec buckets by, or undefined for totals only. For `auto`, returns the
 * finest step that the dataset allows and that satisfies
 * `nights × 86,400 ÷ step seconds ≤ AUTO_BUCKETS`.
 */
export function granularityOf(
  dataset: Dataset,
  { nights, granularity }: Bucketing,
): Granularity | undefined {
  if (granularity !== "auto") {
    return granularity;
  }

  // `month` over the longest range, 3,660 nights, is 122 buckets, so it fits unless AUTO_BUCKETS
  // drops below that.
  return (
    granularitiesFor(dataset, nights).find((step) => countBuckets(nights, step) <= AUTO_BUCKETS) ??
    Granularity.Month
  );
}

/**
 * Maps a list that has at least one item and returns a list typed as non-empty. zod's unions need
 * that type, and a plain `map` returns a list typed as possibly empty.
 */
function mapNonEmpty<Item, Mapped>(
  [first, ...rest]: readonly [Item, ...Item[]],
  map: (item: Item) => Mapped,
): [Mapped, ...Mapped[]] {
  return [map(first), ...rest.map((item) => map(item))];
}

/** Builds the schema for the fields of one dataset's spec, each checked on its own. */
// oxlint-disable-next-line typescript/explicit-function-return-type -- zod infers this schema's type; writing it out would repeat the schema
function buildFieldsSchema(dataset: Dataset) {
  const columns = z.enum(namesOf(dataset.columns));

  return z.strictObject({
    v: z.literal(2),
    dataset: z.literal(dataset.name),
    nights,
    calculations: z
      .array(buildCalculationSchema(dataset))
      .min(1)
      .max(LIMITS.calculations)
      .default([{ op: CalculationOp.Count }]),
    where: buildConditionSchema(dataset).optional(),
    breakdowns: z.array(buildBreakdownSchema(dataset)).max(LIMITS.breakdowns).default([]),
    // An order names a calculation by its op and column, or a breakdown by its column alone.
    orders: z
      .array(
        z.strictObject({
          op: z.enum(CalculationOp).optional(),
          column: columns.optional(),
          order: z.enum(SortOrder).default(SortOrder.Descending),
        }),
      )
      .max(LIMITS.calculations + LIMITS.breakdowns)
      .default([]),
    havings: z
      .array(
        z.strictObject({
          calculate_op: z.enum(CalculationOp),
          column: columns.optional(),
          op: z.enum(Comparison),
          value: z.union([z.number(), z.string()]),
        }),
      )
      .max(LIMITS.havings)
      .default([]),
    limit: z.int().min(1).max(LIMITS.limit).default(DEFAULT_LIMIT),
    granularity: z.enum([...granularitiesFor(dataset), "auto"]).optional(),
  });
}

/** Describes a spec whose fields each passed their own checks, before the checks across fields. */
type Fields = z.output<ReturnType<typeof buildFieldsSchema>>;
/** Describes a problem with a spec, at a path such as `["orders", 1]`. */
type Problem = { path: (string | number)[]; message: string };

const formatNightCount = (count: number): string =>
  count === 1 ? "1 night" : `${count.toFixed(0)} nights`;

/** Reports a named step when the range has more nights than `MAX_NIGHTS` allows for that step. */
function findRangeProblems(dataset: Dataset, { nights, granularity }: Fields): Problem[] {
  const count = countNights(nights);

  if (granularity === undefined || granularity === "auto" || count <= MAX_NIGHTS[granularity]) {
    return [];
  }

  const allowed = granularitiesFor(dataset, nights).join(", ");

  return [
    {
      path: ["granularity"],
      message: `${granularity} covers at most ${formatNightCount(MAX_NIGHTS[granularity])}, and this range has ${count.toFixed(0)}. A range this long allows ${allowed}, or auto`,
    },
  ];
}

/** Reports each group that is nested deeper than `LIMITS.levels`. */
function findDeepGroups(
  condition: Condition,
  path: Problem["path"],
  parents: readonly GroupWord[],
): Problem[] {
  const group = readGroup(condition);

  if (group === undefined) {
    return [];
  }

  const { word, members } = group;
  // A group with its parent's word counts as part of the parent's level, because the condition
  // matches the same rows without the group's brackets.
  const words = parents.at(-1) === word ? parents : [...parents, word];

  return words.length > LIMITS.levels
    ? [{ path, message: `groups nest at most ${LIMITS.levels.toFixed(0)} levels deep` }]
    : members.flatMap((member, index) => findDeepGroups(member, [...path, word, index], words));
}

/** Reports a condition with too many filters or with groups nested too deep. */
function findConditionProblems({ where }: Fields): Problem[] {
  if (where === undefined) {
    return [];
  }

  const count = listFilters(where).length;

  return [
    ...(count > LIMITS.filters
      ? [
          {
            path: ["where"],
            message: `a query has at most ${LIMITS.filters.toFixed(0)} filters, and this one has ${count.toFixed(0)}`,
          },
        ]
      : []),
    ...findDeepGroups(where, ["where"], []),
  ];
}

/** Reports each value that repeats an earlier value in the list. */
function findRepeats(values: readonly string[], field: string): Problem[] {
  return values.flatMap((value, index) =>
    values.indexOf(value) < index
      ? [{ path: [field, index], message: `${value} is already in ${field}` }]
      : [],
  );
}

/** Reports a calculation, breakdown, or order that's written twice. */
function findRepeatProblems({ calculations, breakdowns, orders }: Fields): Problem[] {
  const ordered = orders.map(({ op, column }) =>
    op === undefined ? (column ?? "") : formatCalculationLabel({ op, column }),
  );

  return [
    ...findRepeats(calculations.map(formatCalculationLabel), "calculations"),
    ...findRepeats(breakdowns, "breakdowns"),
    ...findRepeats(ordered, "orders"),
  ];
}

/** Reports each order that refers to neither a calculation nor a breakdown of the same spec. */
function findOrderProblems({ calculations, breakdowns, orders }: Fields): Problem[] {
  const labels = calculations.map(formatCalculationLabel);
  const isNamed = (op: CalculationOp | undefined, column: string | undefined): boolean =>
    op === undefined
      ? breakdowns.some((one) => one === column)
      : labels.includes(formatCalculationLabel({ op, column }));

  return orders.flatMap(({ op, column }, index) =>
    isNamed(op, column)
      ? []
      : [
          {
            path: ["orders", index],
            message: `an order must name a calculation or a breakdown of this query: ${[...labels, ...breakdowns].join(", ")}`,
          },
        ],
  );
}

const HAVING_VALUES = {
  number: { schema: z.number(), expected: "a number" },
  integer: { schema: z.number(), expected: "a number" },
  timestamp: { schema: instant, expected: "a time with its offset" },
  date: { schema: date, expected: "a date" },
};

/**
 * Reports a having that names a calculation missing from the spec, or that compares with the wrong
 * kind of value. Most calculations compare with a number. MIN and MAX of a time or date column
 * compare with a time or date.
 */
function findHavingProblems(dataset: Dataset, { calculations, havings }: Fields): Problem[] {
  const labels = calculations.map(formatCalculationLabel);

  return havings.flatMap(({ calculate_op: op, column, value }, index): Problem[] => {
    const label = formatCalculationLabel({ op, column });

    if (!labels.includes(label)) {
      return [
        {
          path: ["havings", index],
          message: `a having must name a calculation of this query: ${labels.join(", ")}`,
        },
      ];
    }

    const { schema, expected } = HAVING_VALUES[getCalculationKind(dataset, { op, column })];

    return schema.safeParse(value).success
      ? []
      : [{ path: ["havings", index, "value"], message: `${label} compares with ${expected}` }];
  });
}

/**
 * Builds the schema for one dataset's spec. The schema checks each field, then runs the checks
 * across fields.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- zod infers this schema's type; writing it out would repeat the schema
function buildSpecSchema(dataset: Dataset) {
  return buildFieldsSchema(dataset).superRefine((fields, context) => {
    const problems = [
      ...findRangeProblems(dataset, fields),
      ...findConditionProblems(fields),
      ...findRepeatProblems(fields),
      ...findOrderProblems(fields),
      ...findHavingProblems(dataset, fields),
    ];

    for (const { path, message } of problems) {
      context.addIssue({ code: "custom", path, message });
    }
  });
}

/**
 * Validates a builder query against the registry. A parsed spec uses only columns that its dataset
 * defines, with operations and values that each column's kind allows.
 *
 * The schema nests unions on `dataset`, then on `column` for a filter, then on `op`. zod picks a
 * union's member by that one field, so it reports a wrong value at the field that holds it.
 *
 * The schema accepts only version 2. `parseSpec` also accepts version 1.
 */
export const querySpec = z.discriminatedUnion("dataset", mapNonEmpty(DATASETS, buildSpecSchema));
/** Describes a query as it's written. Only `v`, `dataset`, and `nights` are required. */
export type QuerySpecInput = z.input<typeof querySpec>;
/** Describes a query after parsing, with every default filled in. */
export type QuerySpec = z.output<typeof querySpec>;
export type Calculation = QuerySpec["calculations"][number];
export type Filter = z.output<ReturnType<typeof buildFilterSchema>>;
export type Order = QuerySpec["orders"][number];
export type Having = QuerySpec["havings"][number];

/** Describes where a spec is wrong, such as `where.and[0].op`, and what's allowed there. */
export type SpecIssue = { path: string; message: string };

const formatPath = (path: readonly PropertyKey[]): string =>
  path
    .map((key) => (typeof key === "number" ? `[${key.toFixed(0)}]` : `.${String(key)}`))
    .join("")
    .replace(/^\./v, "");

export type SpecParsed = { kind: "parsed"; spec: QuerySpec };

export type SpecRejected = { kind: "rejected"; issues: SpecIssue[] };

/**
 * Rewrites a version 1 spec as version 2. Version 1 had a flat list of `filters`, and
 * `filter_combination` joined all of them with AND or OR.
 */
const specV1 = z
  .looseObject({
    v: z.literal(1),
    filters: z.array(z.custom<Condition>()).default([]),
    filter_combination: z.enum(["AND", "OR"]).default("AND"),
  })
  .transform(({ filters, filter_combination, ...rest }) => ({
    ...rest,
    v: 2,
    ...(filters.length === 0
      ? {}
      : {
          where: buildGroup({
            word: filter_combination === "AND" ? "and" : "or",
            members: filters,
          }),
        }),
  }));

const isV1 = (input: unknown): boolean =>
  typeof input === "object" && input !== null && "v" in input && input.v === 1;

/**
 * Checks a spec from a link, the builder, or an agent, and fills in its defaults. It first
 * converts a version 1 spec to version 2, because saved links, the query history, and findings can
 * contain version 1 specs.
 */
export function parseSpec(input: unknown): SpecParsed | SpecRejected {
  const upgraded = isV1(input) ? specV1.safeParse(input) : undefined;
  const parsed =
    upgraded?.success === false ? upgraded : querySpec.safeParse(upgraded?.data ?? input);

  if (!parsed.success) {
    const issues = parsed.error.issues.map(({ path, message }) => ({
      path: formatPath(path),
      message,
    }));

    return { kind: "rejected", issues };
  }

  return { kind: "parsed", spec: parsed.data };
}
