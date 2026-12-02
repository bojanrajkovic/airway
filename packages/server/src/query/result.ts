// Turns the rows of a compiled query's statements into the parts of a QueryResult.
import type { Cell, Group } from "@airway/contract/api/query";
import { capRows } from "./run.ts";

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
