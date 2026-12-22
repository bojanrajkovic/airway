// Turns the rows of a compiled query's statements into the parts of a QueryResult.
import type { Cell, Group, SeriesRow } from "@airway/contract/api/query";
import { capRows } from "../db/run.ts";

export type Groups = { groups: Group[]; truncated: boolean };

/**
 * Splits each row of the totals statement into a group, ranked in the statement's order. The
 * statement returns up to one row past `limit`. `classifyGroups` drops that row and marks the
 * result truncated.
 */
export function classifyGroups(
  rows: Cell[][],
  { breakdowns, limit }: { breakdowns: number; limit: number },
): Groups {
  const capped = capRows(rows, limit);

  return {
    truncated: capped.truncated,
    groups: capped.rows.map((row, index) => ({
      rank: index + 1,
      breakdowns: row.slice(0, breakdowns),
      totals: row.slice(breakdowns),
    })),
  };
}

/**
 * Turns each row of the series statement into a series row. A row has the group's rank, the
 * bucket's start, then one value per calculation.
 */
export function toSeriesRows(rows: readonly Cell[][]): SeriesRow[] {
  return rows.flatMap(([group, bucket, ...values]) =>
    typeof group === "number" &&
    (bucket instanceof Temporal.Instant || bucket instanceof Temporal.PlainDate)
      ? [{ bucket, group, values }]
      : [],
  );
}
