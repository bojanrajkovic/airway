import { AIRSENSE, getStep, type DataLabel } from "@airway/edf/airsense";
import type { EdfSignalHeader } from "@airway/edf/header";
import { valuesOf } from "../enum.ts";
import { getDecimalsForStep, type ColumnUnit } from "./units.ts";

/** Stands for the home time zone in a column's SQL. `render` turns it into a bound parameter. */
export const homeZone: unique symbol = Symbol("homeZone");
type SqlPart = string | typeof homeZone;

declare const trusted: unique symbol;
/**
 * Marks SQL that a developer typed in a `sql` template. Every part comes from source code, so the
 * SQL is safe to put in a statement.
 */
type TrustedSql = { readonly parts: readonly SqlPart[]; readonly [trusted]: true };

function trust(parts: readonly SqlPart[]): TrustedSql {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one place a TrustedSql is made, from a template's source text
  return { parts } as TrustedSql;
}

/**
 * Tags SQL written in a registry file. Interpolated values must be `TrustedSql` or `homeZone`, so
 * interpolating any other string fails to compile.
 */
export function sql(
  strings: TemplateStringsArray,
  ...values: readonly (TrustedSql | typeof homeZone)[]
): TrustedSql {
  const parts = strings.flatMap((text, index): SqlPart[] => {
    const value = values[index];

    if (value === undefined) {
      return [text];
    }

    return typeof value === "symbol" ? [text, value] : [text, ...value.parts];
  });

  return trust(parts);
}

/** Maps each marker to the number of its bound parameter, such as 3 for `$3`. */
type RenderParameters = { homeZone: number };

/** Returns the SQL text with each marker replaced by its parameter. */
export function render(trustedSql: TrustedSql, parameters: RenderParameters): string {
  return trustedSql.parts
    .map((part) => (typeof part === "string" ? part : `$${parameters.homeZone.toFixed(0)}`))
    .join("");
}

type Described = {
  name: string;
  /** Tells a person or an agent choosing columns what the column means. */
  description: string;
  /** A computed column sets `sql`. Every other column reads the table column of the same name. */
  sql?: TrustedSql;
};

// An optional property can't be set to undefined, so a column without SQL omits `sql`.
const computed = (sql: TrustedSql | undefined): Pick<Described, "sql"> =>
  sql === undefined ? {} : { sql };
export type TimeColumn = Described & { role: "time"; kind: "timestamp" | "date" };
export type DimensionColumn = Described &
  (
    | { role: "dimension"; kind: "integer" | "boolean" }
    | { role: "dimension"; kind: "enum"; values: readonly [string, ...string[]] }
  );
/**
 * Lists the ways to combine a nights metric's nightly values into one value for a week or month.
 * docs/trends.md describes each one.
 */
export enum Combine {
  Rate = "rate",
  Median = "median",
  Max = "max",
  Mean = "mean",
}

/** Lists the `AIRSENSE` file types that a `signal` column can come from. */
type SignalFile = "pld" | "str";

/** Identifies an EDF signal by its `AIRSENSE` file type and its label. */
type Recorded<K extends SignalFile = SignalFile> = {
  [File in K]: { file: File; label: DataLabel<(typeof AIRSENSE)[File]> };
}[K];

export type MetricColumn = Described & {
  role: "metric";
  kind: "number";
  /**
   * Identifies the EDF signal that ingest reads the column's values from. It's null for a column that
   * airway computes.
   */
  recorded: Recorded | null;
  /** The unit that the column's values are stored in, and their number of decimals. */
  unit: ColumnUnit;
};

/**
 * Describes the metric column that `signal` returns. Its `name` has a literal type, and its
 * `recorded` is never null.
 */
type SignalColumn<K extends SignalFile, N extends string> = Omit<
  MetricColumn,
  "name" | "recorded"
> & { name: N; recorded: Recorded<K> };

/**
 * Adds `combine` to a metric of the `nights` dataset. Only nights are combined into weeks and
 * months, so only a nights metric sets `combine`. A per-hour index also sets `weight` to the usage
 * column that its nightly values are weighted by.
 */
export type NightsMetric = MetricColumn &
  (
    | { combine: Combine.Rate; weight: "usage" | "adjusted_usage" }
    | { combine: Exclude<Combine, Combine.Rate> }
  );
export type Column = TimeColumn | DimensionColumn | MetricColumn;

export type Dataset = {
  /** Identifies the dataset and its table in the derived schema. */
  name: string;
  description: string;
  /**
   * `grain` is the shortest time step that a query can bucket the dataset's rows into. A `nights`
   * row covers a whole night, so its grain is `night`.
   */
  grain: Granularity.TwoSeconds | Granularity.Night;
  columns: readonly [Column, ...Column[]];
};

/**
 * Builds a metric column for a value that the machine recorded. The column's unit and decimals come
 * from the signal's header in `AIRSENSE`.
 */
export function signal<K extends SignalFile, const N extends string>(
  file: K,
  label: DataLabel<(typeof AIRSENSE)[K]>,
  name: N,
  description: string,
): SignalColumn<K, N> {
  const signals: readonly EdfSignalHeader[] = AIRSENSE[file].signals;
  const header = signals.find((one) => one.label === label);

  // `label`'s type allows only the labels in `AIRSENSE[file]`, so `find` always returns a header.
  if (header === undefined) {
    throw new Error(`AIRSENSE.${file} has no signal ${label}`);
  }

  return {
    name,
    description,
    role: "metric",
    kind: "number",
    unit: { unit: header.unit, decimals: getDecimalsForStep(getStep(header)) },
    recorded: { file, label },
  };
}

/** Builds a metric column for a value that airway computes, in a unit that airway chooses. */
export function metric(
  name: string,
  unit: ColumnUnit,
  description: string,
  columnSql?: TrustedSql,
): MetricColumn {
  return {
    name,
    description,
    ...computed(columnSql),
    role: "metric",
    kind: "number",
    unit,
    recorded: null,
  };
}

/** Returns the unit that a metric column is stored in, or undefined for a time or dimension column. */
export const getMetricUnit = (column: Column): ColumnUnit | undefined =>
  column.role === "metric" ? column.unit : undefined;

export function dimension(
  name: string,
  kind: "integer" | "boolean",
  description: string,
  columnSql?: TrustedSql,
): DimensionColumn {
  return { name, description, ...computed(columnSql), role: "dimension", kind };
}

export function enumeration(
  name: string,
  values: readonly [string, ...string[]],
  description: string,
): DimensionColumn {
  return { name, description, role: "dimension", kind: "enum", values };
}

export function time(name: string, kind: TimeColumn["kind"], description: string): TimeColumn {
  return { name, description, role: "time", kind };
}

/** Lists the time steps that a query can bucket by, shortest first. */
export enum Granularity {
  TwoSeconds = "2s",
  ThirtySeconds = "30s",
  OneMinute = "1m",
  FiveMinutes = "5m",
  FifteenMinutes = "15m",
  OneHour = "1h",
  Night = "night",
  Week = "week",
  Month = "month",
}

/** Lists the operations that compare a column with one value. */
export enum Comparison {
  Equal = "=",
  NotEqual = "!=",
  GreaterThan = ">",
  GreaterOrEqual = ">=",
  LessThan = "<",
  LessOrEqual = "<=",
}
const EQUALITY = [Comparison.Equal, Comparison.NotEqual] as const;
/** Lists the operations that compare a column with a list of values. */
export enum Membership {
  In = "in",
  NotIn = "not-in",
}
/** Lists the operations that check whether a column has a value. */
export enum NullCheck {
  Exists = "exists",
  DoesNotExist = "does-not-exist",
}
export type FilterOperation = Comparison | Membership | NullCheck;

/** Returns the filter operations that a query can apply to `column`. */
export function operationsFor(column: Column): readonly FilterOperation[] {
  switch (column.kind) {
    case "number":
    case "timestamp":
    case "date": {
      return [...valuesOf(Comparison), ...valuesOf(NullCheck)];
    }

    case "integer": {
      return [...valuesOf(Comparison), ...valuesOf(Membership), ...valuesOf(NullCheck)];
    }

    case "enum": {
      return [...EQUALITY, ...valuesOf(Membership), ...valuesOf(NullCheck)];
    }

    case "boolean": {
      return [...EQUALITY, ...valuesOf(NullCheck)];
    }
  }
}
