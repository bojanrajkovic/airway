// Compiles a builder query's spec to SQL. docs/query.md (Compiling to SQL) describes the
// statement and how each clause compiles.
import pg from "pg";
import type { ResultColumn } from "@airway/contract/api/query";
import {
  calculationKind,
  calculationLabel,
  CalculationOp,
  FilterCombination,
  type Calculation,
  type Filter,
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
  /** Returns one row, with each calculation computed over the whole night range. */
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

/**
 * Compiles a parsed spec to SQL. Every value from the spec is a bound parameter, and the SQL text
 * comes only from the registry and this file.
 */
export function compile(spec: QuerySpec, { zone, nights }: CompileOptions): Compiled {
  const dataset: Dataset | undefined = DATASETS.find(({ name }) => name === spec.dataset);
  assertFound(dataset, spec.dataset);

  const binder = createBinder(zone);

  const range = `night between ${binder.bind(nights.from.toString(), "date")} and ${binder.bind(nights.to.toString(), "date")}`;
  const joiner = spec.filter_combination === FilterCombination.And ? " and " : " or ";
  const filters = spec.filters.map((filter) => predicate(dataset, filter, binder));
  const where = filters.length === 0 ? range : `${range} and (${filters.join(joiner)})`;

  const selected = spec.calculations.map(
    (calculation, index) => `${aggregate(dataset, calculation, binder)} as c${index.toFixed(0)}`,
  );

  return {
    totals: {
      text: `select ${selected.join(", ")}\nfrom ${pg.escapeIdentifier(dataset.name)}\nwhere ${where}`,
      values: binder.values,
    },
    columns: spec.calculations.map((calculation, index) =>
      calculationColumn(dataset, calculation, index),
    ),
  };
}
