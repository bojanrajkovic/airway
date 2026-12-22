// This file can start an OpenTelemetry SDK because the db project isolates each test file.
import { test } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { pino } from "pino";
import { afterEach, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryRunner } from "../../src/db/run.ts";
import { SqlService, type RunSql } from "../../src/sql/sql-service.ts";
import { ran } from "../support/run.ts";

const { spans } = inMemoryTelemetry();

let pools: Pools | undefined = undefined;

function service(databaseUrl: string): SqlService {
  const logger = pino({ level: "silent" });
  pools = createPools({ databaseUrl, readDatabaseUrl: databaseUrl }, logger);

  return new SqlService(new QueryRunner(pools.api, "api", logger));
}

afterEach(async () => {
  await pools?.[Symbol.asyncDispose]();
  pools = undefined;
  spans.reset();
});

const options = (cap = 100): RunSql => ({ cap, signal: new AbortController().signal });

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

  test("returns a SQL error for a value that a Temporal type can't represent", async ({
    databaseUrl,
  }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("select timestamptz 'infinity'", options());

    expect(result).toMatchObject({ kind: "sql_error" });
  });

  test("returns Postgres's syntax error for EXPLAIN", async ({ databaseUrl }) => {
    const sql = service(databaseUrl);

    const result = await sql.run("explain select 1", options());

    expect(result).toEqual({
      kind: "sql_error",
      code: "42601",
      message: 'syntax error at or near "select"',
    });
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
