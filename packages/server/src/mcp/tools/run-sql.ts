import { AGENT_ROW_LIMIT, agentInput } from "@airway/contract/api/agent";
import { SqlStatement, SqlText } from "@airway/contract/api/procedures";
import type { RunServiceError } from "../../history/run-service.ts";
import { toolResult } from "../result.ts";
import { defineTool, INTERNAL_ERROR, type ToolError } from "../tool.ts";

/** Returns the error that tells an agent why a query or a statement didn't run. */
export function toToolError(error: RunServiceError): ToolError {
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
    case "unavailable":
    case "code_collision":
      return INTERNAL_ERROR;
  }
}

export const runSql = defineTool(
  {
    name: "run_sql",
    title: "Run SQL",
    description: [
      "Runs one read-only PostgreSQL SELECT statement against the CPAP data and returns its rows.",
      "The tables are in the `derived` schema, and numbers are in the units the device stored.",
      `A result has at most ${String(AGENT_ROW_LIMIT)} rows. When \`truncated\` is true, aggregate or filter to get the rest.`,
      "`short_link` opens the statement in airway. Give it to the person with your answer.",
    ].join(" "),
    access: "read",
    input: agentInput(SqlStatement, { sql: SqlText.max(20_000).describe("One SELECT statement.") }),
  },
  ({ sql }, { services, author, signal }) =>
    services.runs
      .runSql(sql, author, signal)
      .map(({ columns, rows, truncated, shortLink }) =>
        toolResult({ columns: columns.map((column) => column.name), rows, truncated, shortLink }),
      )
      .mapErr(toToolError),
);
