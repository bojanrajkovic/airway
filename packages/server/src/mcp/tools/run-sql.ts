import { AGENT_ROW_LIMIT, createAgentInput } from "@airway/contract/api/agent";
import { SqlStatement, SqlText } from "@airway/contract/api/procedures";
import type { RunRefused } from "../../db/run.ts";
import { formatColumnName } from "../../query/agent-table.ts";
import { formatToolResult } from "../result.ts";
import { defineTool, type ToolError } from "../tool.ts";

/** Returns the error that tells an agent why a query or a statement didn't run. */
export function toToolError(error: RunRefused): ToolError {
  switch (error.kind) {
    case "sql_error":
      return { kind: "query_error", message: error.message };
    case "timeout":
      return {
        kind: "query_error",
        message:
          "The statement ran past the time limit. Narrow its filters, or aggregate before returning rows.",
      };
    case "cancelled":
      return { kind: "query_error", message: "The call was cancelled." };
  }
}

export const runSql = defineTool(
  {
    name: "run_sql",
    title: "Run SQL",
    description: [
      "Runs one read-only PostgreSQL SELECT statement against the CPAP data and returns its rows.",
      "The tables are in the `derived` schema, and numbers are in the units the device stored.",
      "When you select a metric unchanged, its column name in the result includes the unit, such as `leak_p95 (L/s)`. In SQL, write the name without the unit.",
      "When a CTE groups `samples` or `breaths` into a short list and you check each event against that list, declare the CTE `AS MATERIALIZED`. Otherwise PostgreSQL can recompute it for every event.",
      `A result has at most ${String(AGENT_ROW_LIMIT)} rows. When \`truncated\` is true, aggregate or filter to get the rest.`,
      "`short_link` opens the statement in airway. Give it to the person with your answer.",
    ].join(" "),
    access: "read",
    input: createAgentInput(SqlStatement, {
      sql: SqlText.max(20_000).describe("One SELECT statement."),
    }),
  },
  async ({ sql }, { services, author, signal }) => {
    const outcome = await services.runs.runSql(sql, author, signal);
    if (outcome.kind !== "ran") {
      return toToolError(outcome);
    }

    const { columns, rows, truncated, shortLink } = outcome.result;

    return formatToolResult({
      columns: columns.map(({ name, unit }) => formatColumnName(name, unit)),
      rows,
      truncated,
      shortLink,
    });
  },
);
