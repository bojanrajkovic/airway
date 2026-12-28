import type { QueryResult } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { Channel, type Author } from "@airway/contract/author";
import { querySpec } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import { test, withClient } from "@airway/testing/postgres";
import { describe, expect, vi } from "vitest";
import type { RunRefused } from "../../src/db/run.ts";
import { RunService } from "../../src/history/run-service.ts";
import { HistoryStore } from "../../src/history/history-store.ts";
import { LinkStore } from "../../src/links/link-store.ts";
import { QueryService } from "../../src/query/query-service.ts";
import { SqlService } from "../../src/sql/sql-service.ts";
import { testCore } from "../support/core.ts";
import { notesDb } from "../support/notes.ts";
import { ran } from "../support/run.ts";

const SAM: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Web };
const AGENT: Author = { ...SAM, channel: Channel.Mcp };
const SPEC = querySpec.parse({ v: 2, dataset: "events", nights: { last: 7 } });
const RESULT: QueryResult = {
  columns: [{ key: "c0", label: "COUNT", kind: "integer" }],
  nights: {
    from: Temporal.PlainDate.from("2030-01-25"),
    to: Temporal.PlainDate.from("2030-01-31"),
  },
  groups: [{ rank: 1, breakdowns: [], totals: [12] }],
  series: {
    granularity: Granularity.Night,
    rows: [
      { group: 1, bucket: Temporal.PlainDate.from("2030-01-31"), values: [5] },
      { group: 1, bucket: Temporal.PlainDate.from("2030-02-01"), values: [7] },
    ],
  },
  totals: [],
  truncated: true,
};
const TABLE: SqlResult = {
  columns: [{ name: "n", kind: "number" }],
  rows: [[1], [2]],
  truncated: false,
};
const SQL_ROW_LIMIT = 25;
const never = (): AbortSignal => new AbortController().signal;

type Fakes = {
  query?: RunRefused;
  sql?: RunRefused;
};

type Harness = { runs: RunService; history: HistoryStore; caps: number[] };

/** Builds a `RunService` with real links and history, and with query and SQL services that return fixed results. */
async function runsOn(databaseUrl: string, fail: Fakes = {}): Promise<Harness> {
  const db = await notesDb(databaseUrl);
  const history = new HistoryStore(db.write.db);
  const caps: number[] = [];
  const { config, clock } = testCore();
  const query = new QueryService(db.getRunner("api"), clock, config.timeZone);
  vi.spyOn(query, "run").mockResolvedValue(
    fail.query ?? { kind: "ran", result: RESULT, derivedVersion: 1 },
  );
  const sql = new SqlService(db.getRunner("api"));
  vi.spyOn(sql, "run").mockImplementation(async (_text, { cap }) => {
    caps.push(cap);

    return await Promise.resolve(fail.sql ?? { kind: "ran", result: TABLE });
  });
  const links = new LinkStore(db.write.db, new URL("https://airway.example.test"));
  const runs = new RunService({ query, sql, links, history }, SQL_ROW_LIMIT);

  return { runs, history, caps };
}

const count = async (databaseUrl: string, table: string): Promise<number> =>
  await withClient(databaseUrl, async (client) => {
    const result = await client.query<{ n: number }>(
      `select count(*)::int as n from notes.${table}`,
    );

    return result.rows[0]?.n ?? -1;
  });

describe("RunService", () => {
  test("records one run of a spec with its author, short code, row count, and truncation", async ({
    databaseUrl,
  }) => {
    const { runs, history } = await runsOn(databaseUrl);

    const { result } = ran(await runs.runSpec(SPEC, SAM, never()));
    const { entries } = await history.list({ limit: 50 });

    expect(result.groups).toEqual(RESULT.groups);
    expect(result.shortLink).toMatch(/^https:\/\/airway\.example\.test\/s\/[0-9a-z]{10}$/v);
    expect(result.link).toMatch(/^https:\/\/airway\.example\.test\/explore\?q=/v);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      shortCode: result.shortLink.slice(-10),
      target: { kind: "spec", spec: SPEC },
      author: SAM,
      // One group and two series rows.
      rowCount: 3,
      truncated: true,
    });
    expect(entries[0]?.ranAt).toBeInstanceOf(Temporal.Instant);
  });

  test("records each run of a statement with its author's channel, and passes the row limit to SqlService", async ({
    databaseUrl,
  }) => {
    const { runs, history, caps } = await runsOn(databaseUrl);

    const { result } = ran(await runs.runSql("select n from numbers", AGENT, never()));
    await runs.runSql("select n from numbers", SAM, never());
    const { entries } = await history.list({ limit: 50 });

    expect(result.rows).toEqual(TABLE.rows);
    expect(result.shortLink).toMatch(/^https:\/\/airway\.example\.test\/s\/[0-9a-z]{10}$/v);
    expect(caps).toEqual([SQL_ROW_LIMIT, SQL_ROW_LIMIT]);
    expect(
      entries.map(({ author, target, rowCount }) => [author.channel, target, rowCount]),
    ).toEqual([
      ["web", { kind: "sql", text: "select n from numbers" }, 2],
      ["mcp", { kind: "sql", text: "select n from numbers" }, 2],
    ]);
    expect(await count(databaseUrl, "short_links")).toBe(1);
  });

  test.for<RunRefused>([
    { kind: "sql_error", code: "42P01", message: "no such table" },
    { kind: "cancelled" },
  ])("records nothing for a run that ends in $kind", async (error, { databaseUrl }) => {
    const { runs } = await runsOn(databaseUrl, { query: error, sql: error });

    expect(await runs.runSpec(SPEC, SAM, never())).toEqual(error);
    expect(await runs.runSql("select 1", SAM, never())).toEqual(error);
    expect(await count(databaseUrl, "query_history")).toBe(0);
  });
});

describe("HistoryStore.list", () => {
  test("pages the runs newest first, and returns no cursor on the last page", async ({
    databaseUrl,
  }) => {
    const { runs, history } = await runsOn(databaseUrl);
    await runs.runSql("select 1", SAM, never());
    await runs.runSpec(SPEC, SAM, never());
    await runs.runSql("select 3", SAM, never());

    const first = await history.list({ limit: 2 });
    const second = await history.list({ limit: 2, before: first.before ?? undefined });

    expect(first.entries.map(({ target }) => target.kind)).toEqual(["sql", "spec"]);
    expect(first.before).toBe(first.entries.at(-1)?.id);
    expect(second.entries.map(({ target }) => target)).toEqual([{ kind: "sql", text: "select 1" }]);
    expect(second.before).toBeNull();
  });
});
