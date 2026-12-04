import type { Cell, QueryResult } from "@airway/contract/api/query";

/** Describes a builder result as one flat table, the form an agent reads. */
export type AgentTable = { columns: string[]; rows: Cell[][] };

/**
 * Flattens a builder result into one table. A result without a series has one row per group, with
 * the breakdowns and then the totals. A result with a series has one row per group and bucket, with
 * the bucket's start, the group's breakdowns, and the bucket's values. The rows stay sorted
 * by group rank and then by time. A metric's column name ends with its display unit,
 * such as `P95(leak) (L/min)`.
 */
export function toTable({ columns, groups, series }: QueryResult): AgentTable {
  const names = columns.map(({ label, unit }) =>
    unit === undefined ? label : `${label} (${unit.unit})`,
  );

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
