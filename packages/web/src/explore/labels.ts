import {
  WEB_ROW_LIMIT,
  type Cell,
  type Group,
  type QueryResult,
  type ResultColumn,
} from "@airway/contract/api/query";
import type { Condition } from "@airway/contract/query/condition";
import {
  getCalculationKind,
  formatCalculationLabel,
  CalculationOp,
  SortOrder,
  type Calculation,
  type CalculationReference,
  type Filter,
  type Having,
  type Order,
  type QuerySpec,
} from "@airway/contract/query/spec";
import {
  Comparison,
  Granularity,
  Membership,
  getMetricUnit,
  NullCheck,
  type Column,
  type FilterOperation,
} from "@airway/contract/registry/define";
import { getDisplayUnit } from "@airway/contract/registry/units";
import { formatAxisTitle } from "../charts/axes.ts";
import { formatCell, formatDateRange, formatDayTime, formatNumber } from "../lib/format.ts";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { buildResultAxis } from "./chartSeries.ts";
import { datasetOf, type OrderTarget, type RemovedClause } from "./draft.ts";
import { toBucketX, type Bucket } from "./selection.ts";
import { toOuterGroup } from "./where.ts";

/** Returns a count of nights as text, such as `1 night` or `30 nights`. */
export const formatNightCount = (count: number): string =>
  count === 1 ? "1 night" : `${String(count)} nights`;

/** Maps each step to its name in the results header, such as `Week` or `15m`. */
export const STEP_LABELS: Record<Granularity, string> = {
  [Granularity.TwoSeconds]: "2s",
  [Granularity.ThirtySeconds]: "30s",
  [Granularity.OneMinute]: "1m",
  [Granularity.FiveMinutes]: "5m",
  [Granularity.FifteenMinutes]: "15m",
  [Granularity.OneHour]: "1h",
  [Granularity.Night]: "Night",
  [Granularity.Week]: "Week",
  [Granularity.Month]: "Month",
};

/**
 * Maps each step to the period that a chart's heading shows, such as `week` in `events per week`.
 */
export const STEP_PERIODS: Record<Granularity, string> = {
  [Granularity.TwoSeconds]: "2 seconds",
  [Granularity.ThirtySeconds]: "30 seconds",
  [Granularity.OneMinute]: "minute",
  [Granularity.FiveMinutes]: "5 minutes",
  [Granularity.FifteenMinutes]: "15 minutes",
  [Granularity.OneHour]: "hour",
  [Granularity.Night]: "night",
  [Granularity.Week]: "week",
  [Granularity.Month]: "month",
};

/**
 * Returns a breakdown value as text. A value from a fixed-value column, such as the events
 * dataset's `type`, appears as its name, for example `Obstructive apnea`. Null appears as
 * `(empty)`.
 */
export function formatBreakdownLabel(cell: Cell, column: ResultColumn, zone: string): string {
  if (cell === null) {
    return "(empty)";
  }

  if (column.kind === "enum" && typeof cell === "string") {
    return formatValueLabel(cell);
  }

  return formatCell(cell, column.unit, zone);
}

/**
 * Joins a group's breakdown values with ` · ` into a label, such as `Obstructive apnea · 3`. A
 * query without breakdowns has one group, labeled `All rows`.
 */
export function formatGroupLabel(group: Group, breakdowns: ResultColumn[], zone: string): string {
  if (breakdowns.length === 0) {
    return "All rows";
  }

  return breakdowns
    .map((column, index) => formatBreakdownLabel(group.breakdowns[index] ?? null, column, zone))
    .join(" · ");
}

/**
 * Returns a result's columns as the explorer shows them. A mean of whole numbers, such as AVG of an
 * event count, gets one decimal, so 2.6 doesn't show as 3.
 */
export function toShownColumns(columns: ResultColumn[], spec: QuerySpec): ResultColumn[] {
  return columns.map((column) => {
    const op = column.key.startsWith("c")
      ? spec.calculations[Number(column.key.slice(1))]?.op
      : undefined;

    return op === CalculationOp.Avg && column.unit?.decimals === 0
      ? { ...column, unit: { ...column.unit, decimals: 1 } }
      : column;
  });
}

/**
 * Returns the nights that a result read and how many there are, such as
 * `Sep 4 – Dec 2, 2026 · 90 nights`. A range across two years shows both years, and a range of one
 * night shows one date.
 */
export function formatNightsLabel({ from, to }: QueryResult["nights"]): string {
  const count = from.until(to).days + 1;

  return `${formatDatesLabel({ from, to })} · ${String(count)} ${count === 1 ? "night" : "nights"}`;
}

/**
 * Returns the Rows panel's heading for `bucket` of `result`. The heading is the title that the
 * chart's tooltip shows for the bucket, such as `Tue, Nov 24 → Wed, Nov 25`. For a null bucket, or
 * a result without a series, the heading is the result's nights as `formatNightsLabel` writes them.
 */
export function formatBucketLabel(
  bucket: Bucket | null,
  result: QueryResult,
  zone: string,
): string {
  return bucket === null || result.series === undefined
    ? formatNightsLabel(result.nights)
    : formatAxisTitle(
        buildResultAxis(result.nights, result.series.granularity, zone),
        toBucketX(bucket),
        zone,
      );
}

/**
 * Returns a range of nights as dates, such as `Sep 4 – Dec 2, 2026`, or as one date when the range
 * covers one night.
 */
export function formatDatesLabel({ from, to }: QueryResult["nights"]): string {
  return formatDateRange(from, to);
}

/** Maps each filter operation to the text that a filter's chip shows for it. */
export const OPERATION_LABELS: Record<FilterOperation, string> = {
  [Comparison.Equal]: "=",
  [Comparison.NotEqual]: "≠",
  [Comparison.GreaterThan]: ">",
  [Comparison.GreaterOrEqual]: "≥",
  [Comparison.LessThan]: "<",
  [Comparison.LessOrEqual]: "≤",
  [Membership.In]: "in",
  [Membership.NotIn]: "not in",
  [NullCheck.Exists]: "exists",
  [NullCheck.DoesNotExist]: "does not exist",
};

/**
 * Returns one value of a filter or a having as text: a fixed value's name, a date such as
 * `Dec 1, 2026`, a time in `zone` such as `Wed, Dec 2, 2:00:00 AM EST`, or a number or a boolean
 * as written.
 */
function formatFilterValue(
  value: string | number | boolean,
  kind: Column["kind"],
  zone: string,
): string {
  if (typeof value !== "string") {
    return String(value);
  }

  if (kind === "date") {
    const date = Temporal.PlainDate.from(value);

    return formatDatesLabel({ from: date, to: date });
  }

  return kind === "timestamp"
    ? formatDayTime(Temporal.Instant.from(value), zone)
    : formatValueLabel(value);
}

/**
 * Returns the text of a filter's chip in the builder, such as `duration ≥ 10 s`,
 * `type in Obstructive apnea, Hypopnea`, or `ahi exists`. A number uses the column's display
 * unit, which follows the number.
 */
export function formatFilterLabel(spec: QuerySpec, filter: Filter, zone: string): string {
  const lead = `${filter.column} ${OPERATION_LABELS[filter.op]}`;

  if (!("value" in filter)) {
    return lead;
  }

  const column = datasetOf(spec).columns.find(({ name }) => name === filter.column);
  const kind = column?.kind ?? "number";
  const values = Array.isArray(filter.value) ? filter.value : [filter.value];
  const text = values.map((value) => formatFilterValue(value, kind, zone)).join(", ");
  const unit = column === undefined ? undefined : getColumnUnit(column);

  return unit === undefined ? `${lead} ${text}` : `${lead} ${text} ${unit}`;
}

/**
 * Returns a filter's label, or the labels of a group's members joined with the group's word. It
 * writes an inner group in brackets, as in `type = Hypopnea and (duration ≥ 10 s or hour_of_night < 4)`.
 */
export function formatConditionLabel(spec: QuerySpec, condition: Condition, zone: string): string {
  if ("column" in condition) {
    return formatFilterLabel(spec, condition, zone);
  }

  const { word, members } = toOuterGroup(condition);

  return members
    .map((member) => {
      const label = formatConditionLabel(spec, member, zone);

      return "column" in member ? label : `(${label})`;
    })
    .join(` ${word} `);
}

/** Returns the step as the summary writes it, such as `, by week`, or `, auto step` for `auto`. */
function formatStep(step: QuerySpec["granularity"]): string {
  if (step === undefined) {
    return "";
  }

  return step === "auto" ? ", auto step" : `, by ${STEP_PERIODS[step]}`;
}

/**
 * Returns a one-line summary of a builder query for the history and the phone layout, such as
 * `COUNT of events by type where duration ≥ 10 s having COUNT > 5, last 90 nights, by week`. The
 * summary joins the havings with `and`. Without a step, the line ends with the nights.
 */
export function summarizeSpec(spec: QuerySpec, zone: string): string {
  const calculations = spec.calculations.map(formatCalculationLabel).join(", ");
  const breakdowns = spec.breakdowns.length === 0 ? "" : ` by ${spec.breakdowns.join(", ")}`;
  const filters =
    spec.where === undefined ? "" : ` where ${formatConditionLabel(spec, spec.where, zone)}`;
  const havings =
    spec.havings.length === 0
      ? ""
      : ` having ${spec.havings.map((one) => formatHavingLabel(spec, one, zone)).join(" and ")}`;
  const { nights } = spec;
  const range =
    "last" in nights
      ? nights.last === 1
        ? "last night"
        : `last ${String(nights.last)} nights`
      : formatDatesLabel({
          from: Temporal.PlainDate.from(nights.from),
          to: Temporal.PlainDate.from(nights.to),
        });

  return `${calculations} of ${spec.dataset}${breakdowns}${filters}${havings}, ${range}${formatStep(spec.granularity)}`;
}

/**
 * Returns the message that explains why the server truncated a result. When the result has as many
 * groups as the spec's limit, the server cut groups. Otherwise it cut the series at 10,000 rows.
 */
export function formatTruncatedMessage(result: QueryResult, spec: QuerySpec): string {
  return result.groups.length >= spec.limit
    ? `The table and charts show only the first ${String(spec.limit)} groups. Narrow the filters or break down by fewer columns.`
    : `This query returned more than ${formatNumber(WEB_ROW_LIMIT, 0)} rows, so the charts are missing points for the groups at the bottom of the table. Choose fewer nights or a longer step.`;
}

/**
 * Returns the unit that the explorer shows a column's values in, such as `s` or `L/min`, or
 * undefined for a column without a unit.
 */
export function getColumnUnit(column: Column): string | undefined {
  const stored = getMetricUnit(column);

  // A metric such as an index has the unit "".
  return stored === undefined || stored.unit === "" ? undefined : getDisplayUnit(stored).unit;
}

/**
 * Returns the unit that the explorer shows a calculation's values in, such as `s` for
 * P95(duration). Returns undefined for COUNT and COUNT_DISTINCT, which return counts, and for a
 * column without a unit.
 */
export function getCalculationUnit(
  spec: QuerySpec,
  { op, column: name }: CalculationReference,
): string | undefined {
  if (name === undefined || op === CalculationOp.CountDistinct) {
    return undefined;
  }

  const column = datasetOf(spec).columns.find((one) => one.name === name);

  return column === undefined ? undefined : getColumnUnit(column);
}

/**
 * Returns the text of a calculation's chip in the builder. The text is the calculation's label and
 * the unit of its values, such as `P95(duration) · s`. For a calculation without a unit, the text is
 * only the label.
 */
export function formatCalculationChip(spec: QuerySpec, calculation: Calculation): string {
  const label = formatCalculationLabel(calculation);
  const unit = getCalculationUnit(spec, calculation);

  return unit === undefined ? label : `${label} · ${unit}`;
}

/**
 * Returns the text of a having's chip in the builder, such as `COUNT > 5`,
 * `AVG(leak) ≥ 24 L/min`, or `MAX(night) ≤ Dec 1, 2026`. A number is in the calculation's display
 * unit, and the unit follows the number. A time is in `zone`.
 */
export function formatHavingLabel(spec: QuerySpec, having: Having, zone: string): string {
  const calculation = { op: having.calculate_op, column: having.column };
  const kind = getCalculationKind(datasetOf(spec), calculation);
  const lead = `${formatCalculationLabel(calculation)} ${OPERATION_LABELS[having.op]} ${formatFilterValue(having.value, kind, zone)}`;
  const unit = getCalculationUnit(spec, calculation);

  return unit === undefined ? lead : `${lead} ${unit}`;
}

/**
 * Returns the label of the calculation or the breakdown that an order sorts by, such as
 * `P95(duration)` or `type`.
 */
export function formatTargetLabel({ op, column }: OrderTarget): string {
  return op === undefined ? (column ?? "") : formatCalculationLabel({ op, column });
}

/** Returns the text of an order's chip in the builder, such as `COUNT, descending`. */
export function formatOrderLabel(order: Order): string {
  return `${formatTargetLabel(order)}, ${order.order}`;
}

/**
 * Returns the line that says how the server ranks the groups of a query without orders, such as
 * "Groups rank by COUNT, descending". The server ranks them by the first calculation. Returns null
 * for a query with orders. Also returns null for a query without breakdowns, because its result is
 * one group.
 */
export function formatRank(spec: QuerySpec): string | null {
  const [first] = spec.calculations;

  return first === undefined || spec.orders.length > 0 || spec.breakdowns.length === 0
    ? null
    : `Groups rank by ${formatCalculationLabel(first)}, ${SortOrder.Descending}`;
}

/**
 * Returns the name of a clause that a dataset switch removed, such as `P95(duration)` for a
 * calculation or `filter on duration` for a filter.
 */
function formatClauseLabel(clause: RemovedClause): string {
  switch (clause.kind) {
    case "calculation": {
      return formatCalculationLabel(clause.calculation);
    }

    case "filter": {
      return `filter on ${clause.filter.column}`;
    }

    case "breakdown": {
      return `breakdown by ${clause.column}`;
    }

    case "order": {
      return `order by ${formatTargetLabel(clause.order)}`;
    }

    case "having": {
      const { calculate_op: op, column } = clause.having;

      return `having on ${formatCalculationLabel({ op, column })}`;
    }
  }
}

/**
 * Returns the line that lists the clauses that a dataset switch removed, such as
 * `Removed unsupported clauses: P95(duration), filter on duration.`
 */
export function formatRemovedMessage(removed: RemovedClause[]): string {
  const lead =
    removed.length === 1 ? "Removed an unsupported clause" : "Removed unsupported clauses";

  return `${lead}: ${removed.map(formatClauseLabel).join(", ")}.`;
}
