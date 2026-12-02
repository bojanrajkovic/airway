// Compiles a builder query's spec to SQL. docs/query.md (Compiling to SQL) describes the
// statement and how each clause compiles.
import pg from "pg";
import type { ResultColumn } from "@airway/contract/api/query";
import {
  calculationKind,
  calculationLabel,
  CalculationOp,
  FilterCombination,
  SortOrder,
  type Calculation,
  type Filter,
  type Having,
  type QuerySpec,
} from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import {
  Comparison,
  homeZone,
  Membership,
  NullCheck,
  render,
  type Column,
  type Dataset,
} from "@airway/contract/registry/define";
import { displayUnit, toStored, type ColumnUnit } from "@airway/contract/registry/units";
import type { Statement } from "./run.ts";
import { storedUnit } from "./units.ts";

/** Describes one column of a compiled statement's rows. */
export type OutputColumn = ResultColumn & {
  /** `stored` is the unit of the statement's values, for a column that has one. */
  stored?: ColumnUnit;
};

export type Compiled = {
  /**
   * Returns one row per group, in rank order, with each calculation computed over the whole night
   * range. With breakdowns or havings, it returns up to one group more than the spec's limit.
   */
  totals: Statement;
  /** Lists the columns of a row, in order. */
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
  /** Adds `value` and returns its placeholder with a cast, such as `$3::float8`. */
  bind: (value: unknown, cast: string) => string;
  /** Returns the number of the home zone's parameter. The first call adds the zone. */
  zone: () => number;
};

function createBinder(zone: string): Binder {
  const values: unknown[] = [];
  let zoneNumber = 0;

  return {
    values,
    bind: (value, cast) => `$${values.push(value).toFixed(0)}::${cast}`,
    zone: () => {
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

function columnOf(dataset: Dataset, name: string): Column {
  const column = dataset.columns.find((one) => one.name === name);
  assertFound(column, `${dataset.name}.${name}`);

  return column;
}

/** Returns the SQL that reads `column` from a row of its table. */
function expression(column: Column, { zone }: Binder): string {
  if (column.sql === undefined) {
    return pg.escapeIdentifier(column.name);
  }

  // Only SQL with the zone marker gets the zone parameter.
  const number = column.sql.parts.includes(homeZone) ? zone() : 0;

  return `(${render(column.sql, { homeZone: number })})`;
}

// An integer binds as int8, because the spec accepts whole numbers past int4's range.
const CASTS: Record<Column["kind"], string> = {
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
function predicate(dataset: Dataset, filter: Filter, binder: Binder): string {
  const column = columnOf(dataset, filter.column);
  const sql = expression(column, binder);

  if (!("value" in filter)) {
    return filter.op === NullCheck.Exists ? `${sql} is not null` : `${sql} is null`;
  }

  // A filter's number is in the display unit, and the table holds the stored unit.
  const unit = storedUnit(dataset.name, column);
  const stored = (value: number | string | boolean): number | string | boolean =>
    typeof value === "number" && unit !== undefined ? toStored(value, unit) : value;
  const { op, value } = filter;
  const bound = Array.isArray(value) ? value.map(stored) : stored(value);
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

/** Returns the aggregate that computes a calculation over a group of rows. */
function aggregate(dataset: Dataset, calculation: Calculation, binder: Binder): string {
  if (calculation.op === CalculationOp.Count) {
    return "count(*)";
  }

  const sql = expression(columnOf(dataset, calculation.column), binder);

  if (calculation.op === CalculationOp.CountDistinct) {
    return `count(distinct ${sql})`;
  }

  const fraction = FRACTIONS[calculation.op];

  if (fraction !== undefined) {
    return `percentile_cont(${fraction}) within group (order by ${sql})`;
  }

  const name = FUNCTIONS[calculation.op];
  assertFound(name, calculation.op);

  return `${name}(${sql})`;
}

/**
 * Returns the output column for one calculation. A SUM, AVG, MIN, MAX, or percentile of a metric is
 * in the metric's unit, so its column has the stored and display units.
 */
function calculationColumn(
  dataset: Dataset,
  calculation: Calculation,
  index: number,
): OutputColumn {
  const column: OutputColumn = {
    key: `c${index.toFixed(0)}`,
    label: calculationLabel(calculation),
    kind: calculationKind(dataset, calculation),
  };

  if (calculation.op === CalculationOp.Count || calculation.op === CalculationOp.CountDistinct) {
    return column;
  }

  const stored = storedUnit(dataset.name, columnOf(dataset, calculation.column));

  return stored === undefined ? column : { ...column, stored, unit: displayUnit(stored) };
}

/** Describes a breakdown's values, which have the column's kind and no unit. */
const breakdownColumn = (dataset: Dataset, name: string, index: number): OutputColumn => ({
  key: `b${index.toFixed(0)}`,
  label: name,
  kind: columnOf(dataset, name).kind,
});

type Query = { dataset: Dataset; spec: QuerySpec; nights: CompileOptions["nights"] };

/**
 * Returns the query that computes one row per combination of breakdown values. It names the
 * breakdowns `b0`, `b1`, and the calculations `c0`, `c1`. Without breakdowns it returns one row.
 */
function grouped({ dataset, spec, nights }: Query, binder: Binder): string {
  const range = `night between ${binder.bind(nights.from.toString(), "date")} and ${binder.bind(nights.to.toString(), "date")}`;
  const joiner = spec.filter_combination === FilterCombination.And ? " and " : " or ";
  const filters = spec.filters.map((filter) => predicate(dataset, filter, binder));
  const where = filters.length === 0 ? range : `${range} and (${filters.join(joiner)})`;

  const breakdowns = spec.breakdowns.map((_, index) => `b${index.toFixed(0)}`);
  const selected = [
    ...spec.breakdowns.map(
      (name, index) =>
        `${expression(columnOf(dataset, name), binder)} as ${breakdowns[index] ?? ""}`,
    ),
    ...spec.calculations.map(
      (calculation, index) => `${aggregate(dataset, calculation, binder)} as c${index.toFixed(0)}`,
    ),
  ];

  return [
    `select ${selected.join(", ")}`,
    `from ${pg.escapeIdentifier(dataset.name)}`,
    `where ${where}`,
    ...(breakdowns.length === 0 ? [] : [`group by ${breakdowns.join(", ")}`]),
  ].join("\n");
}

/** Returns the alias of the spec's calculation that an order or a having names. */
function calculationAlias(
  spec: QuerySpec,
  reference: Parameters<typeof calculationLabel>[0],
): string {
  const label = calculationLabel(reference);

  return `c${spec.calculations.findIndex((one) => calculationLabel(one) === label).toFixed(0)}`;
}

/** Returns the condition that keeps the groups a having matches. */
function havingPredicate({ dataset, spec }: Query, having: Having, binder: Binder): string {
  const reference = { op: having.calculate_op, column: having.column };
  const kind = calculationKind(dataset, reference);
  const unit =
    having.column === undefined
      ? undefined
      : calculationColumn(dataset, { op: having.calculate_op, column: having.column }, 0).stored;
  // A having's number is in the display unit, as a filter's is.
  const value =
    typeof having.value === "number" && unit !== undefined
      ? toStored(having.value, unit)
      : having.value;
  // A count compares as float8, because a having's number may have a fraction.
  const cast = kind === "integer" ? "float8" : CASTS[kind];

  return `${calculationAlias(spec, reference)} ${COMPARISONS[having.op]} ${binder.bind(value, cast)}`;
}

/**
 * Returns the keys that rank the groups. The spec's orders come first, or the first calculation
 * descending when the spec has none. Each breakdown that the spec didn't order follows, ascending.
 * The breakdowns decide every tie, so each query returns the same ranks. Empty values sort last in
 * both directions.
 */
function orderKeys(spec: QuerySpec): string[] {
  const explicit = spec.orders.map(({ op, column, order }): [string, SortOrder] => [
    op === undefined
      ? `b${spec.breakdowns.indexOf(column ?? "").toFixed(0)}`
      : calculationAlias(spec, { op, column }),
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
 * The wrapper refers to each breakdown and calculation by its alias.
 */
function ranked(query: Query, binder: Binder, limit: number): string {
  const inner = grouped(query, binder);
  const havings = query.spec.havings.map((having) => havingPredicate(query, having, binder));

  return [
    "select * from (",
    inner,
    ") g",
    ...(havings.length === 0 ? [] : [`where ${havings.join(" and ")}`]),
    `order by ${orderKeys(query.spec).join(", ")}`,
    `limit ${binder.bind(limit, "int4")}`,
  ].join("\n");
}

/**
 * Compiles a parsed spec to SQL. Every value from the spec is a bound parameter, and the SQL text
 * comes only from the registry and this file.
 */
export function compile(spec: QuerySpec, { zone, nights }: CompileOptions): Compiled {
  const dataset: Dataset | undefined = DATASETS.find(({ name }) => name === spec.dataset);
  assertFound(dataset, spec.dataset);

  const query = { dataset, spec, nights };
  const binder = createBinder(zone);
  // One row past the limit shows that the query had more groups.
  const text =
    spec.breakdowns.length === 0 && spec.havings.length === 0
      ? grouped(query, binder)
      : ranked(query, binder, spec.limit + 1);

  return {
    totals: { text, values: binder.values },
    columns: [
      ...spec.breakdowns.map((name, index) => breakdownColumn(dataset, name, index)),
      ...spec.calculations.map((calculation, index) =>
        calculationColumn(dataset, calculation, index),
      ),
    ],
  };
}
