import { agentResult } from "@airway/contract/api/agent";
import { test, withClient } from "@airway/testing/postgres";
import type { Client } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { expect } from "vitest";
import { prepareNext, swapNext } from "../../src/ingest/tables/meta.ts";
import { alwaysReady, testApp, testCore } from "../support/core.ts";
import { call, connect } from "../support/mcp.ts";
import { notesDb } from "../support/notes.ts";

async function clientOn(databaseUrl: string): Promise<Client> {
  const db = await notesDb(databaseUrl);
  const app = testApp(testCore(), db, { webRoot: undefined, checkReadiness: alwaysReady });

  return await connect(async (request) => await app.request(request));
}

test("run_sql returns the rows with a short link and records the run as an agent's", async ({
  databaseUrl,
}) => {
  const client = await clientOn(databaseUrl);

  const { text, isError } = await call(client, "run_sql", {
    sql: "select n, date '2030-01-31' as night from generate_series(1, 250) n",
  });
  const result = agentResult.parse(JSON.parse(text));
  const history = await withClient(
    databaseUrl,
    async (found) =>
      await found.query<{ short_code: string; author_channel: string; row_count: number }>(
        "select short_code, author_channel, row_count, truncated from notes.query_history",
      ),
  );

  expect(isError).toBe(false);
  expect(result.columns).toEqual(["n", "night"]);
  expect(result.rows).toHaveLength(200);
  expect(result.rows[0]).toEqual([1, "2030-01-31"]);
  expect(result.truncated).toBe(true);
  expect(result.link).toBeUndefined();
  expect(history.rows).toEqual([
    {
      short_code: result.short_link?.slice(-10),
      author_channel: "mcp",
      row_count: 200,
      truncated: true,
    },
  ]);
});

test("run_sql adds the stored unit to the column name of a metric selected unchanged", async ({
  databaseUrl,
}) => {
  await withClient(databaseUrl, async (db) => {
    await prepareNext(db);
    await swapNext(db, pino({ level: "silent" }));
  });
  const client = await clientOn(databaseUrl);

  const { text } = await call(client, "run_sql", {
    sql: "select night, ahi, leak_p95, leak_p95 * 60 as per_minute from nights",
  });

  expect(agentResult.parse(JSON.parse(text)).columns).toEqual([
    "night",
    "ahi",
    "leak_p95 (L/s)",
    "per_minute",
  ]);
});

test("run_sql returns the same short link for a statement with CRLF or LF line endings", async ({
  databaseUrl,
}) => {
  const client = await clientOn(databaseUrl);

  const crlf = await call(client, "run_sql", { sql: "select 1\r\nas n" });
  const lf = await call(client, "run_sql", { sql: "select 1\nas n" });

  expect(agentResult.parse(JSON.parse(crlf.text)).short_link).toBe(
    agentResult.parse(JSON.parse(lf.text)).short_link,
  );
});

test("run_sql returns Postgres's message for a statement that fails", async ({ databaseUrl }) => {
  const client = await clientOn(databaseUrl);

  const result = await call(client, "run_sql", { sql: "select missing" });

  expect(result).toEqual({ isError: true, text: 'column "missing" does not exist' });
});
