// This file can start an OpenTelemetry SDK because the db project isolates each test file.
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { pino } from "pino";
import { afterEach, describe, expect, vi } from "vitest";
import type { DbModule } from "../../src/db/module.ts";
import { prepareNext, swapNext } from "../../src/ingest/tables/meta.ts";
import { SqlService } from "../../src/sql/sql-service.ts";
import { testDb } from "../support/core.ts";
import { ran } from "../support/run.ts";

const { spans } = inMemoryTelemetry();

let db: DbModule | undefined = undefined;

function service(databaseUrl: string, logger = pino({ level: "silent" })): SqlService {
  db = testDb(databaseUrl, { logger });

  return new SqlService(db.getRunner("api"));
}

afterEach(async () => {
  await db?.[Symbol.asyncDispose]();
  db = undefined;
  spans.reset();
});

/** Replaces the derived schema with new, empty tables, as a rebuild does. */
async function rebuildEmpty(databaseUrl: string): Promise<void> {
  await withClient(databaseUrl, async (client) => {
    await prepareNext(client);
    await swapNext(client, pino({ level: "silent" }));
  });
}

const options = (cap = 100) => ({ cap, signal: new AbortController().signal });

describe("SqlService.run", () => {
  test("runs a statement that ends in semicolons and white space", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("select 1 as n ;;\n", options());

    expect(ran(result).result).toEqual({
      columns: [{ name: "n", kind: "number" }],
      rows: [[1]],
      truncated: false,
    });
  });

  test("caps a statement that ends in a line comment", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("select n from generate_series(1, 5) as n -- all", options(3));

    expect(ran(result).result).toMatchObject({ rows: [[1], [2], [3]], truncated: true });
  });

  test("returns exactly the cap without marking the result truncated", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("select n from generate_series(1, 3) as n", options(3));

    expect(ran(result).result).toMatchObject({ rows: [[1], [2], [3]], truncated: false });
  });

  test("sets each column's kind from its Postgres type and parses the values", async ({
    databaseUrl,
  }) => {
    const sql = service(databaseUrl);

    const result = await sql.run(
      `select 2::int2 as small, avg(n) as mean, 1.5::float8 as ratio, n > 0 as positive,
              timestamptz '2026-01-15 07:30:00+00' as at,
              timestamp '2026-01-15 02:30:00' as local,
              date '2026-01-14' as night,
              time '02:30:00' as clock,
              'cpap' as label,
              '{"a": 1}'::jsonb as doc
         from generate_series(1, 4) as n
        group by n
        order by n
        limit 1`,
      options(),
    );

    expect(ran(result).result).toEqual({
      columns: [
        { name: "small", kind: "number" },
        { name: "mean", kind: "number" },
        { name: "ratio", kind: "number" },
        { name: "positive", kind: "boolean" },
        { name: "at", kind: "timestamp" },
        { name: "local", kind: "datetime" },
        { name: "night", kind: "date" },
        { name: "clock", kind: "time" },
        { name: "label", kind: "text" },
        { name: "doc", kind: "text" },
      ],
      rows: [
        [
          2,
          1,
          1.5,
          true,
          Temporal.Instant.from("2026-01-15T07:30:00Z"),
          Temporal.PlainDateTime.from("2026-01-15T02:30:00"),
          Temporal.PlainDate.from("2026-01-14"),
          Temporal.PlainTime.from("02:30:00"),
          "cpap",
          '{"a": 1}',
        ],
      ],
      truncated: false,
    });
  });

  test("returns both columns when two share a name", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("select 1 as n, 'one' as n", options());

    expect(ran(result).result).toMatchObject({
      columns: [
        { name: "n", kind: "number" },
        { name: "n", kind: "text" },
      ],
      rows: [[1, "one"]],
    });
  });

  test("returns the stored unit of a metric that the statement selects unchanged", async ({
    databaseUrl,
  }) => {
    await rebuildEmpty(databaseUrl);
    const sql = service(databaseUrl);

    const result = await sql.run(
      `with n as (select night, ahi, leak_p95 as leak from nights)
       select n.night, n.ahi, n.leak, e.duration
         from n join events e using (night)`,
      options(),
    );

    expect(ran(result).result.columns).toEqual([
      { name: "night", kind: "date" },
      { name: "ahi", kind: "number", unit: { unit: "", decimals: 1 } },
      { name: "leak", kind: "number", unit: { unit: "L/s", decimals: 2 } },
      { name: "duration", kind: "number", unit: { unit: "s", decimals: 1 } },
    ]);
  });

  test("omits the unit for an expression or an aggregate on a metric", async ({ databaseUrl }) => {
    await rebuildEmpty(databaseUrl);
    const sql = service(databaseUrl);

    const result = await sql.run(
      "select leak_p95 * 60 as leak_p95, avg(leak_p95) as mean from nights group by leak_p95",
      options(),
    );

    expect(ran(result).result.columns).toEqual([
      { name: "leak_p95", kind: "number" },
      { name: "mean", kind: "number" },
    ]);
  });

  test("returns units after a rebuild replaces the tables", async ({ databaseUrl }) => {
    await rebuildEmpty(databaseUrl);
    const sql = service(databaseUrl);
    await sql.run("select leak_p95 from nights", options());

    await rebuildEmpty(databaseUrl);
    const result = await sql.run("select leak_p95 from nights", options());

    expect(ran(result).result.columns).toEqual([
      { name: "leak_p95", kind: "number", unit: { unit: "L/s", decimals: 2 } },
    ]);
  });

  test("returns units when a rebuild replaces the tables while the statement runs", async ({
    databaseUrl,
  }) => {
    await rebuildEmpty(databaseUrl);
    const sql = service(databaseUrl);

    await withClient(databaseUrl, async (client) => {
      const waitUntil = async (condition: string): Promise<void> => {
        await vi.waitFor(async () => {
          const { rows } = await client.query<{ met: boolean }>(`select ${condition} as met`);
          expect(rows[0]?.met).toBe(true);
        });
      };

      // The statement waits for this lock, so the rebuild can swap the schemas while the
      // statement runs.
      await client.query("select pg_advisory_lock(538)");
      const running = sql.run(
        `select leak_p95
           from (select pg_advisory_xact_lock(538)) held left join nights on true`,
        options(),
      );
      await waitUntil(
        "exists (select from pg_locks where locktype = 'advisory' and objid = 538 and not granted)",
      );

      // The rebuild renames the schemas, then waits for the statement to finish before dropping the
      // old schema.
      const rebuilding = rebuildEmpty(databaseUrl);
      await waitUntil("to_regnamespace('derived_old') is not null");
      await client.query("select pg_advisory_unlock(538)");

      expect(ran(await running).result.columns).toEqual([
        { name: "leak_p95", kind: "number", unit: { unit: "L/s", decimals: 2 } },
      ]);
      await rebuilding;
    });
  });

  test("returns a SQL error for a value that a Temporal type can't represent", async ({
    databaseUrl,
  }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("select timestamptz 'infinity'", options());

    expect(result).toMatchObject({ kind: "sql_error" });
  });

  test("returns Postgres's syntax error for EXPLAIN and logs it at info", async ({
    databaseUrl,
  }) => {
    const lines: unknown[] = [];
    const logger = pino({ level: "info" }, { write: (line) => lines.push(JSON.parse(line)) });
    const sql = service(databaseUrl, logger);

    const result = await sql.run("explain select 1", options());

    expect(result).toEqual({
      kind: "sql_error",
      code: "42601",
      message: 'syntax error at or near "select"',
    });
    expect(lines).toMatchObject([{ level: 30, code: "42601" }]);
  });

  test("records the pool, row count, and truncation on a sql.run span", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    await sql.run("select n from generate_series(1, 5) as n", options(3));

    const [span] = spans.getFinishedSpans().filter(({ name }) => name === "SqlService.run");
    expect(span?.attributes).toEqual({
      "db.client.connection.pool.name": "api",
      "airway.sql.rows": 3,
      "airway.sql.truncated": true,
    });
  });

  test("marks the span failed for a statement that Postgres rejects", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    await sql.run("select nothing", options());

    const [span] = spans.getFinishedSpans().filter(({ name }) => name === "SqlService.run");
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.attributes["error.type"]).toBe("sql_error");
  });
});
