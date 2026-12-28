// Compiles a builder query's spec to SQL.
import pg from "pg";
import type { ResultColumn } from "@airway/contract/api/query";
import type { Condition } from "@airway/contract/query/condition";
import {
  getCalculationKind,
  formatCalculationLabel,
  CalculationOp,
  granularityOf,
  SortOrder,
  type Calculation,
  type Filter,
  type Having,
  type QuerySpec,
} from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import {
  Comparison,
  Granularity,
  homeZone,
  Membership,
  getMetricUnit,
  NullCheck,
  render,
  type Column,
  type Dataset,
} from "@airway/contract/registry/define";
import { getDisplayUnit, toStored, type ColumnUnit } from "@airway/contract/registry/units";
import type { Statement } from "../db/run.ts";

/** Describes one column of a compiled statement's rows. */
export type OutputColumn = ResultColumn & {
  /** `stored` is the unit of the statement's values, for a column that has one. */
  stored?: ColumnUnit;
};

/** Adds the stored and display units to `described` when `column` is a metric that has a unit. */
export function withUnits(column: Column, described: ResultColumn): OutputColumn {
  const stored = getMetricUnit(column);

  return stored === undefined ? described : { ...described, stored, unit: getDisplayUnit(stored) };
}

type Compiled = {
  /**
   * Returns one row per group, in rank order, with each calculation computed over the whole night
   * range. With breakdowns or havings, it returns up to one group more than the spec's limit.
   */
  groups: Statement;
  /**
   * Returns one row with each calculation over every matched row. Only a spec with breakdowns or
   * havings has it, because any other spec's `groups` statement returns that row.
   */
  totals?: Statement;
  /**
   * Holds the series statement and its step. Each row of the statement has a group's rank, a
   * bucket's start, then each calculation. The rows cover the groups within the spec's limit, in
   * rank order and then time order. Only a spec with a granularity has a series.
   */
  series?: { statement: Statement; granularity: Granularity };
  /** Lists the columns of a `groups` row, in order. */
  columns: OutputColumn[];
};

export type CompileOptions = {
  /** `zone` is the home IANA time zone. */
  zone: string;
  /** The query reads the nights from `from` to `to`, both included. */
  nights: { from: Temporal.PlainDate; to: Temporal.PlainDate };
};

/** Collects a statement's values and returns the placeholder for each one. */
type Binder = {
  values: unknown[];
  /**
   * Adds `value` and returns its placeholder with a cast, such as `$3::float8`. Postgres reads the
   * parameter's type from the cast instead of inferring it.
   */
  bind: (value: unknown, cast: string) => string;
  /** Returns the number of the home zone's parameter. The first call adds the zone. */
  bindZone: () => number;
};

export function createBinder(zone: string): Binder {
  const values: unknown[] = [];
  let zoneNumber = 0;

  return {
    values,
    bind: (value, cast) => `$${values.push(value).toFixed(0)}::${cast}`,
    bindZone: () => {
      zoneNumber ||= values.push(zone);

      return zoneNumber;
    },
  };
}

// parseSpec rejects any dataset or column outside the registry, so a miss is a bug in the caller.
function assertFound<Value>(value: Value | undefined, name: string): asserts value is Value {
  if (value === undefined) {
    throw new Error(`${name} isn't in the registry`);
  }
}

export function columnOf(dataset: Dataset, name: string): Column {
  const column = dataset.columns.find((one) => one.name === name);
  assertFound(column, `${dataset.name}.${name}`);

  return column;
}

/** Returns the SQL that reads `column` from a row of its table. */
export function buildExpression(column: Column, { bindZone }: Binder): string {
  if (column.sql === undefined) {
    return pg.escapeIdentifier(column.name);
  }

  // Only SQL with the zone marker gets the zone parameter.
  const number = column.sql.parts.includes(homeZone) ? bindZone() : 0;

  return `(${render(column.sql, { homeZone: number })})`;
}

// An integer binds as int8, because the spec accepts whole numbers past int4's range.
export const CASTS: Record<Column["kind"], string> = {
  number: "float8",
  integer: "int8",
  boolean: "bool",
  enum: "text",
  timestamp: "timestamptz",
  date: "date",
};

// `is distinct from` also matches a row with no value, so `!=` is the complement of `=`.
const COMPARISONS: Record<Comparison, string> = {
  [Comparison.Equal]: "=",
  [Comparison.NotEqual]: "is distinct from",
  [Comparison.GreaterThan]: ">",
  [Comparison.GreaterOrEqual]: ">=",
  [Comparison.LessThan]: "<",
  [Comparison.LessOrEqual]: "<=",
};

/** Returns the condition that keeps the rows a filter matches. */
function buildPredicate(dataset: Dataset, filter: Filter, binder: Binder): string {
  const column = columnOf(dataset, filter.column);
  const sql = buildExpression(column, binder);

  if (!("value" in filter)) {
    return filter.op === NullCheck.Exists ? `${sql} is not null` : `${sql} is null`;
  }

  // A filter's number is in the display unit, and the table holds the stored unit.
  const unit = getMetricUnit(column);
  const toStoredValue = (value: number | string | boolean): number | string | boolean =>
    typeof value === "number" && unit !== undefined ? toStored(value, unit) : value;
  const { op, value } = filter;
  const bound = Array.isArray(value) ? value.map(toStoredValue) : toStoredValue(value);
  const cast = CASTS[column.kind];

  if (op === Membership.In || op === Membership.NotIn) {
    const list = binder.bind(bound, `${cast}[]`);

    // `not-in` also matches a row with no value, so it's the complement of `in`.
    return op === Membership.In
      ? `${sql} = any(${list})`
      : `(${sql} <> all(${list}) or ${sql} is null)`;
  }

  return `${sql} ${COMPARISONS[op]} ${binder.bind(bound, cast)}`;
}

// compile writes each fraction into the SQL text from this table.
const FRACTIONS: Partial<Record<CalculationOp, string>> = {
  [CalculationOp.P001]: "0.001",
  [CalculationOp.P01]: "0.01",
  [CalculationOp.P05]: "0.05",
  [CalculationOp.P10]: "0.1",
  [CalculationOp.P20]: "0.2",
  [CalculationOp.P25]: "0.25",
  [CalculationOp.P50]: "0.5",
  [CalculationOp.P75]: "0.75",
  [CalculationOp.P80]: "0.8",
  [CalculationOp.P90]: "0.9",
  [CalculationOp.P95]: "0.95",
  [CalculationOp.P99]: "0.99",
  [CalculationOp.P999]: "0.999",
};

const FUNCTIONS: Partial<Record<CalculationOp, string>> = {
  [CalculationOp.Sum]: "sum",
  [CalculationOp.Avg]: "avg",
  [CalculationOp.Min]: "min",
  [CalculationOp.Max]: "max",
};

/**
 * Returns the aggregate that computes a calculation over a group of rows. `calculations` is the
 * query's whole list. When it has several percentiles of one column, they share one
 * `percentile_cont(array[...])`, because Postgres sorts the column once per distinct aggregate.
 */
function buildAggregate(
  dataset: Dataset,
  calculation: Calculation,
  calculations: readonly Calculation[],
  binder: Binder,
): string {
  if (calculation.op === CalculationOp.Count) {
    return "count(*)";
  }

  const sql = buildExpression(columnOf(dataset, calculation.column), binder);

  if (calculation.op === CalculationOp.CountDistinct) {
    return `count(distinct ${sql})`;
  }

  const fraction = FRACTIONS[calculation.op];

  if (fraction !== undefined) {
    const fractions = [
      ...new Set(
        calculations.flatMap((other) =>
          "column" in other && other.column === calculation.column
            ? (FRACTIONS[other.op] ?? [])
            : [],
        ),
      ),
    ];

    return fractions.length === 1
      ? `percentile_cont(${fraction}) within group (order by ${sql})`
      : `(percentile_cont(array[${fractions.join(", ")}]) within group (order by ${sql}))[${(fractions.indexOf(fraction) + 1).toFixed(0)}]`;
  }

  const name = FUNCTIONS[calculation.op];
  assertFound(name, calculation.op);

  return `${name}(${sql})`;
}

/**
 * Returns the output column for one calculation. A SUM, AVG, MIN, MAX, or percentile of a metric is
 * in the metric's unit, so its column has the stored and display units.
 */
function buildCalculationColumn(
  dataset: Dataset,
  calculation: Calculation,
  index: number,
): OutputColumn {
  const column: OutputColumn = {
    key: `c${index.toFixed(0)}`,
    label: formatCalculationLabel(calculation),
    kind: getCalculationKind(dataset, calculation),
  };

  if (calculation.op === CalculationOp.Count || calculation.op === CalculationOp.CountDistinct) {
    return column;
  }

  return withUnits(columnOf(dataset, calculation.column), column);
}

/** Describes a breakdown's values, which have the column's kind and no unit. */
const buildBreakdownColumn = (dataset: Dataset, name: string, index: number): OutputColumn => ({
  key: `b${index.toFixed(0)}`,
  label: name,
  kind: columnOf(dataset, name).kind,
});

type Query = { dataset: Dataset; spec: QuerySpec; nights: CompileOptions["nights"] };

/** Returns the registry's dataset for a parsed spec. */
export function datasetOf(spec: QuerySpec): Dataset {
  const dataset: Dataset | undefined = DATASETS.find(({ name }) => name === spec.dataset);
  assertFound(dataset, spec.dataset);

  return dataset;
}

/** Returns the SQL for a condition, with each group in parentheses. */
function buildConditionSql(dataset: Dataset, condition: Condition, binder: Binder): string {
  if ("and" in condition) {
    return `(${condition.and.map((member) => buildConditionSql(dataset, member, binder)).join(" and ")})`;
  }

  return "or" in condition
    ? `(${condition.or.map((member) => buildConditionSql(dataset, member, binder)).join(" or ")})`
    : buildPredicate(dataset, condition, binder);
}

/** Returns the condition that keeps the rows in the night range that pass the spec's filters. */
export function buildRowCondition({ dataset, spec, nights }: Query, binder: Binder): string {
  const range = `night between ${binder.bind(nights.from.toString(), "date")} and ${binder.bind(nights.to.toString(), "date")}`;

  if (spec.where === undefined) {
    return range;
  }

  // A lone filter becomes a group of one, so the condition always has parentheses.
  const where = "column" in spec.where ? { and: [spec.where] } : spec.where;

  return `${range} and ${buildConditionSql(dataset, where, binder)}`;
}

/**
 * Returns the query that computes one row per combination of breakdown values. It names the
 * breakdowns `b0`, `b1`, and the calculations `c0`, `c1`. Without breakdowns it returns one row.
 * With a `bucket` expression, it returns one row per combination and time bucket.
 */
function buildGroupedSql(query: Query, binder: Binder, bucket?: string): string {
  const { dataset, spec } = query;
  const where = buildRowCondition(query, binder);

  const breakdowns = spec.breakdowns.map((_, index) => `b${index.toFixed(0)}`);
  const keys = bucket === undefined ? breakdowns : [...breakdowns, "bucket"];
  const selected = [
    ...spec.breakdowns.map(
      (name, index) =>
        `${buildExpression(columnOf(dataset, name), binder)} as ${breakdowns[index] ?? ""}`,
    ),
    ...(bucket === undefined ? [] : [`${bucket} as bucket`]),
    ...spec.calculations.map(
      (calculation, index) =>
        `${buildAggregate(dataset, calculation, spec.calculations, binder)} as c${index.toFixed(0)}`,
    ),
  ];

  return [
    `select ${selected.join(", ")}`,
    `from ${pg.escapeIdentifier(dataset.name)}`,
    `where ${where}`,
    ...(keys.length === 0 ? [] : [`group by ${keys.join(", ")}`]),
  ].join("\n");
}

/** Returns the alias of the spec's calculation that an order or a having names. */
function getCalculationAlias(
  spec: QuerySpec,
  reference: Parameters<typeof formatCalculationLabel>[0],
): string {
  const label = formatCalculationLabel(reference);

  return `c${spec.calculations.findIndex((one) => formatCalculationLabel(one) === label).toFixed(0)}`;
}

/** Returns the condition that keeps the groups a having matches. */
function buildHavingPredicate({ dataset, spec }: Query, having: Having, binder: Binder): string {
  const reference = { op: having.calculate_op, column: having.column };
  const kind = getCalculationKind(dataset, reference);
  const unit =
    having.column === undefined
      ? undefined
      : buildCalculationColumn(dataset, { op: having.calculate_op, column: having.column }, 0)
          .stored;
  // A having's number is in the display unit, as a filter's is.
  const value =
    typeof having.value === "number" && unit !== undefined
      ? toStored(having.value, unit)
      : having.value;
  // A count compares as float8, because a having's number may have a fraction.
  const cast = kind === "integer" ? "float8" : CASTS[kind];

  return `${getCalculationAlias(spec, reference)} ${COMPARISONS[having.op]} ${binder.bind(value, cast)}`;
}

/**
 * Returns the keys that rank the groups. The spec's orders come first, or the first calculation
 * descending when the spec has none. Each breakdown that the spec didn't order follows, ascending.
 * The breakdowns decide every tie, so each query returns the same ranks. Empty values sort last in
 * both directions. Postgres sorts them first in a descending order, which would rank a group with no
 * total above every group that has one.
 */
function buildOrderKeys(spec: QuerySpec): string[] {
  const explicit = spec.orders.map(({ op, column, order }): [string, SortOrder] => [
    op === undefined
      ? `b${spec.breakdowns.indexOf(column ?? "").toFixed(0)}`
      : getCalculationAlias(spec, { op, column }),
    order,
  ]);
  const leading: [string, SortOrder][] =
    explicit.length > 0 ? explicit : [["c0", SortOrder.Descending]];
  const rest = spec.breakdowns
    .map((_, index) => `b${index.toFixed(0)}`)
    .filter((alias) => leading.every(([used]) => used !== alias))
    .map((alias): [string, SortOrder] => [alias, SortOrder.Ascending]);

  return [...leading, ...rest].map(
    ([alias, order]) => `${alias} ${order === SortOrder.Ascending ? "asc" : "desc"} nulls last`,
  );
}

/**
 * Wraps the grouped query to keep the groups that pass the havings, in rank order, up to `limit`.
 * The wrapper refers to each breakdown and calculation by its alias. With `numbered`, each row
 * also includes a `rank` column.
 */
function buildRankedSql(query: Query, binder: Binder, limit: number, numbered = false): string {
  const inner = buildGroupedSql(query, binder);
  const havings = query.spec.havings.map((having) => buildHavingPredicate(query, having, binder));
  const order = buildOrderKeys(query.spec).join(", ");

  return [
    numbered ? `select *, row_number() over (order by ${order}) as rank from (` : "select * from (",
    inner,
    ") g",
    ...(havings.length === 0 ? [] : [`where ${havings.join(" and ")}`]),
    `order by ${numbered ? "rank" : order}`,
    `limit ${binder.bind(limit, "int4")}`,
  ].join("\n");
}

// Each bucket starts a whole number of steps after a fixed UTC instant. Every zone's offset is a
// multiple of 15 minutes, so the buckets also start on the zone's clock.
const BINS = {
  [Granularity.TwoSeconds]: "2 seconds",
  [Granularity.ThirtySeconds]: "30 seconds",
  [Granularity.OneMinute]: "1 minute",
  [Granularity.FiveMinutes]: "5 minutes",
  [Granularity.FifteenMinutes]: "15 minutes",
} as const;

/**
 * Returns the SQL for the start of a row's time bucket. The start is an instant for a step shorter
 * than a night, and a date for any other step.
 */
export function bucketOf(step: Granularity, { bindZone }: Binder): string {
  switch (step) {
    case Granularity.TwoSeconds:
    case Granularity.ThirtySeconds:
    case Granularity.OneMinute:
    case Granularity.FiveMinutes:
    case Granularity.FifteenMinutes: {
      return `date_bin('${BINS[step]}', ts, timestamptz '2000-01-01T00:00:00Z')`;
    }

    case Granularity.OneHour: {
      // An hour starts on the zone's clock. Without the zone, a zone whose UTC offset ends in 30 or
      // 45 minutes would have buckets that start at 30 or 45 minutes past the hour. The result is an
      // instant, so a fall-back night's two 01:00 hours are two buckets.
      return `date_trunc('hour', ts, $${bindZone().toFixed(0)})`;
    }

    case Granularity.Week:
    case Granularity.Month: {
      // Postgres would cast a date to timestamptz in the session's zone. The cast to a plain
      // timestamp returns the same date under any session zone. A week starts on Monday.
      return `date_trunc('${step}', night::timestamp)::date`;
    }

    case Granularity.Night: {
      return "night";
    }
  }
}

/**
 * Returns the series query. It buckets every group, then joins the groups within the limit. The
 * join uses `is not distinct from` so that a breakdown's empty values match. Postgres can't hash
 * that comparison, so the join compares one row per group and bucket.
 */
function buildSeriesSql(query: Query, binder: Binder, step: Granularity): string {
  const { spec } = query;
  const buckets = buildGroupedSql(query, binder, bucketOf(step, binder));
  const values = spec.calculations.map((_, index) => `buckets.c${index.toFixed(0)}`);

  // Every bucket belongs to the one group, so the query needs no ranking.
  if (spec.breakdowns.length === 0 && spec.havings.length === 0) {
    return [
      `select 1 as rank, buckets.bucket, ${values.join(", ")} from (`,
      buckets,
      ") buckets",
      "order by buckets.bucket",
    ].join("\n");
  }

  const matches = spec.breakdowns.map(
    (_, index) => `buckets.b${index.toFixed(0)} is not distinct from top.b${index.toFixed(0)}`,
  );

  return [
    "with top as (",
    buildRankedSql(query, binder, spec.limit, true),
    "), buckets as (",
    buckets,
    ")",
    `select top.rank, buckets.bucket, ${values.join(", ")}`,
    "from buckets",
    // Without breakdowns, the one group that passed the havings matches every bucket.
    `join top on ${matches.length === 0 ? "true" : matches.join(" and ")}`,
    "order by top.rank, buckets.bucket",
  ].join("\n");
}

/**
 * Compiles a parsed spec to SQL. Every value from the spec is a bound parameter, and the SQL text
 * comes only from the registry and this file.
 */
export function compile(spec: QuerySpec, { zone, nights }: CompileOptions): Compiled {
  const dataset = datasetOf(spec);
  const query = { dataset, spec, nights };
  const binder = createBinder(zone);
  // One row past the limit shows that the query had more groups.
  const whole = spec.breakdowns.length === 0 && spec.havings.length === 0;
  const text = whole
    ? buildGroupedSql(query, binder)
    : buildRankedSql(query, binder, spec.limit + 1);
  const groups = { text, values: binder.values };
  const columns = [
    ...spec.breakdowns.map((name, index) => buildBreakdownColumn(dataset, name, index)),
    ...spec.calculations.map((calculation, index) =>
      buildCalculationColumn(dataset, calculation, index),
    ),
  ];

  // `auto` picks its step from the number of nights that the query reads.
  const granularity = granularityOf(dataset, {
    nights: { from: nights.from.toString(), to: nights.to.toString() },
    granularity: spec.granularity,
  });

  // Each statement numbers its own parameters.
  const totalsBinder = createBinder(zone);
  const totals = whole
    ? {}
    : {
        totals: {
          text: buildGroupedSql({ ...query, spec: { ...spec, breakdowns: [] } }, totalsBinder),
          values: totalsBinder.values,
        },
      };

  if (granularity === undefined) {
    return { groups, ...totals, columns };
  }

  const seriesBinder = createBinder(zone);
  const statement = {
    text: buildSeriesSql(query, seriesBinder, granularity),
    values: seriesBinder.values,
  };

  return { groups, ...totals, series: { statement, granularity }, columns };
}
