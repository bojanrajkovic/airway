import { test } from "@airway/testing/postgres";
import { onTestFinished, expect } from "vitest";
import { testCore, testDb, testServices } from "../support/core.ts";
import { ran } from "../support/run.ts";

/**
 * Runs a query through a channel's `SqlService` and returns the rows, which hold the connection's
 * application name.
 */
async function poolOf(databaseUrl: string, channel: "web" | "mcp"): Promise<unknown> {
  const db = testDb(databaseUrl);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });
  const { sql } = testServices(testCore(), db)[channel];

  const result = await sql.run("select current_setting('application_name')", {
    cap: 1,
    signal: new AbortController().signal,
  });

  return ran(result).result.rows;
}

test("runs the web channel's queries on the api pool", async ({ databaseUrl }) => {
  expect(await poolOf(databaseUrl, "web")).toEqual([["airway-api"]]);
});

test("runs the MCP channel's queries on the agent pool", async ({ databaseUrl }) => {
  expect(await poolOf(databaseUrl, "mcp")).toEqual([["airway-agent"]]);
});
