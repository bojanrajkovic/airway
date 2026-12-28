import { capForAgent, type AgentCell } from "@airway/contract/api/agent";
import type { Cell, QueryResult } from "@airway/contract/api/query";
import type { ColumnUnit } from "@airway/contract/registry/units";

/** Describes a builder result as one flat table, the form an agent reads. */
export type AgentTable = { columns: string[]; rows: Cell[][] };

/**
 * Returns the column name that an agent reads, which is `name` followed by the unit in
 * parentheses, such as `leak_p95 (L/min)`. Returns only `name` when `unit` is undefined or its
 * text is empty. The unit of an hourly index is empty.
 */
export const formatColumnName = (name: string, unit: ColumnUnit | undefined): string =>
  unit === undefined || unit.unit === "" ? name : `${name} (${unit.unit})`;

/**
 * Flattens a builder result into one table. A result without a series has one row per group, with
 * the breakdowns and then the totals. A result with a series has one row per group and bucket, with
 * the bucket's start, the group's breakdowns, and the bucket's values. The rows stay sorted
 * by group rank and then by time. A metric's column name ends with its display unit,
 * such as `P95(leak) (L/min)`.
 */
export function toTable({ columns, groups, series }: QueryResult): AgentTable {
  const names = columns.map(({ label, unit }) => formatColumnName(label, unit));

  if (series === undefined) {
    return {
      columns: names,
      rows: groups.map(({ breakdowns, totals }) => [...breakdowns, ...totals]),
    };
  }

  const breakdownsOf = new Map(groups.map(({ rank, breakdowns }) => [rank, breakdowns]));

  return {
    columns: ["bucket", ...names],
    rows: series.rows.map(({ bucket, group, values }) => [
      bucket,
      ...(breakdownsOf.get(group) ?? []),
      ...values,
    ]),
  };
}

/**
 * Returns the result's totals as a record whose keys are the column names that an agent reads,
 * such as `{"COUNT": 12}`.
 */
export const toNamedTotals = ({ columns, totals }: QueryResult): Record<string, Cell> =>
  Object.fromEntries(
    columns
      .filter(({ key }) => key.startsWith("c"))
      .map(({ label, unit }, index) => [formatColumnName(label, unit), totals[index] ?? null]),
  );

type CutRows = { rows: AgentCell[][]; truncated: boolean };

// Dates and times become ISO 8601 strings, which is how Temporal prints them.
export const toJson = (cell: Cell): AgentCell =>
  typeof cell === "object" && cell !== null ? cell.toString() : cell;

/**
 * Converts each cell to a JSON value and keeps the leading rows that fit in `budget` characters,
 * as `capForAgent` counts them. A tool result and a finding's snapshot both cut their rows here.
 */
export function cutRows(rows: Cell[][], budget: number): CutRows {
  const { rows: kept, truncated } = capForAgent(
    rows.map((row) => row.map(toJson)),
    budget,
  );

  return { rows: kept, truncated };
}
