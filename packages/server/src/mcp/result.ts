import { AGENT_CHARACTER_LIMIT, AGENT_HINT, type AgentResult } from "@airway/contract/api/agent";
import type { Cell } from "@airway/contract/api/query";
import { cutRows, toJson } from "../query/agent-table.ts";

/** Describes the rows of a tool's table before `formatToolResult` cuts them to fit. */
type ToolTable = {
  columns: string[];
  rows: Cell[][];
  totals?: Record<string, Cell>;
  /** `truncated` is true when the service already dropped rows. */
  truncated: boolean;
  /** `link` opens a builder query in the explorer, or a summary on the trends page. */
  link?: string;
  /** `shortLink` opens a recorded query. */
  shortLink?: string;
};

/**
 * Returns a tool's table as compact JSON text, at most `AGENT_CHARACTER_LIMIT` characters
 * long. It keeps the leading rows that fit. When it drops rows, or the service already did, the
 * result has `truncated: true` and the hint.
 */
export function formatToolResult(table: ToolTable): string {
  const { columns, rows, totals, truncated, link, shortLink } = table;
  const named =
    totals === undefined
      ? {}
      : {
          totals: Object.fromEntries(
            Object.entries(totals).map(([name, value]) => [name, toJson(value)]),
          ),
        };
  const links = {
    ...(link === undefined ? {} : { link }),
    ...(shortLink === undefined ? {} : { short_link: shortLink }),
  };
  // Measures the rest with the hint, its longest form, so the rows can use what remains.
  const rest: AgentResult = {
    columns,
    rows: [],
    ...named,
    ...links,
    truncated: true,
    hint: AGENT_HINT,
  };
  const capped = cutRows(rows, AGENT_CHARACTER_LIMIT - JSON.stringify(rest).length);

  const result: AgentResult =
    capped.truncated || truncated
      ? { ...rest, rows: capped.rows }
      : { columns, rows: capped.rows, ...named, ...links, truncated: false };

  return JSON.stringify(result);
}
