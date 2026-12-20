import type { QueryResult } from "@airway/contract/api/query";
import type { SqlResult } from "@airway/contract/api/sql";
import { Channel, type Author } from "@airway/contract/author";
import { parseSpec } from "@airway/contract/query/spec";
import { Granularity } from "@airway/contract/registry/define";
import { test, withClient } from "@airway/testing/postgres";
import { errAsync, okAsync } from "neverthrow";
import { pino } from "pino";
import { describe, expect } from "vitest";
import { RunService, type RunServiceDependencies } from "../../src/history/run-service.ts";
import { HistoryStore } from "../../src/history/history-store.ts";
import { LinkStore } from "../../src/links/link-store.ts";
import type { RunError } from "../../src/query/run.ts";
import { notesPools } from "../support/notes.ts";

const SAM: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Web };
const AGENT: Author = { ...SAM, channel: Channel.Mcp };
const SPEC = parseSpec({ v: 1, dataset: "events", nights: { last: 7 } })._unsafeUnwrap();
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
  truncated: true,
};
const TABLE: SqlResult = {
  columns: [{ name: "n", kind: "number" }],
  rows: [[1], [2]],
  truncated: false,
};
const never = (): AbortSignal => new AbortController().signal;

type Fakes = {
  query?: RunError;
  sql?: RunError;
};

type Harness = { runs: Record<Channel, RunService>; history: HistoryStore; caps: number[] };

/** Builds a `RunService` for each channel with real links and history, and with query and SQL services that return fixed results. */
async function runsOn(databaseUrl: string, fail: Fakes = {}): Promise<Harness> {
  const pools = await notesPools(databaseUrl);
  const logger = pino({ level: "silent" });
  const history = new HistoryStore(pools.write.db, logger);
  const caps: number[] = [];
  const query: RunServiceDependencies["query"] = {
    run: () =>
      fail.query === undefined
        ? okAsync({ result: RESULT, derivedVersion: 1 })
        : errAsync(fail.query),
  };
  const sql: RunServiceDependencies["sql"] = {
    run: (_text, { cap }) => {
      caps.push(cap);

      return fail.sql === undefined ? okAsync(TABLE) : errAsync(fail.sql);
    },
  };
  const links = new LinkStore(pools.write.db, new URL("https://airway.example.test"), logger);
  const dependencies = { query, sql, links, history };
  const runs = {
    [Channel.Web]: new RunService(dependencies, Channel.Web),
    [Channel.Mcp]: new RunService(dependencies, Channel.Mcp),
  };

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

    const result = (await runs[SAM.channel].runSpec(SPEC, SAM, never()))._unsafeUnwrap();
    const { entries } = (await history.list({ limit: 50 }))._unsafeUnwrap();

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

  test("records one run of a statement, and caps an agent's rows at 200 and the web app's at 10,000", async ({
    databaseUrl,
  }) => {
    const { runs, history, caps } = await runsOn(databaseUrl);

    const result = (
      await runs[AGENT.channel].runSql("select n from numbers", AGENT, never())
    )._unsafeUnwrap();
    await runs[SAM.channel].runSql("select n from numbers", SAM, never());
    const { entries } = (await history.list({ limit: 50 }))._unsafeUnwrap();

    expect(result.rows).toEqual(TABLE.rows);
    expect(result.shortLink).toMatch(/^https:\/\/airway\.example\.test\/s\/[0-9a-z]{10}$/v);
    expect(caps).toEqual([200, 10_000]);
    expect(
      entries.map(({ author, target, rowCount }) => [author.channel, target, rowCount]),
    ).toEqual([
      ["web", { kind: "sql", text: "select n from numbers" }, 2],
      ["mcp", { kind: "sql", text: "select n from numbers" }, 2],
    ]);
    expect(await count(databaseUrl, "short_links")).toBe(1);
  });

  test.for<RunError>([{ kind: "sql_error", message: "no such table" }, { kind: "cancelled" }])(
    "records nothing for a run that ends in $kind",
    async (error, { databaseUrl }) => {
      const { runs } = await runsOn(databaseUrl, { query: error, sql: error });

      expect((await runs[SAM.channel].runSpec(SPEC, SAM, never()))._unsafeUnwrapErr()).toEqual(
        error,
      );
      expect((await runs[SAM.channel].runSql("select 1", SAM, never()))._unsafeUnwrapErr()).toEqual(
        error,
      );
      expect(await count(databaseUrl, "query_history")).toBe(0);
    },
  );
});

describe("HistoryStore.list", () => {
  test("pages the runs newest first, and returns no cursor on the last page", async ({
    databaseUrl,
  }) => {
    const { runs, history } = await runsOn(databaseUrl);
    await runs[SAM.channel].runSql("select 1", SAM, never());
    await runs[SAM.channel].runSpec(SPEC, SAM, never());
    await runs[SAM.channel].runSql("select 3", SAM, never());

    const first = (await history.list({ limit: 2 }))._unsafeUnwrap();
    const second = (
      await history.list({ limit: 2, before: first.before ?? undefined })
    )._unsafeUnwrap();

    expect(first.entries.map(({ target }) => target.kind)).toEqual(["sql", "spec"]);
    expect(first.before).toBe(first.entries.at(-1)?.id);
    expect(second.entries.map(({ target }) => target)).toEqual([{ kind: "sql", text: "select 1" }]);
    expect(second.before).toBeNull();
  });
});
