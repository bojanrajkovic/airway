// This file can start an OpenTelemetry SDK because the db project isolates each test file.
import { createRequire } from "node:module";
import { test } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanKind } from "@opentelemetry/api";
import { sql } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { DatabaseError } from "pg";
import { pino } from "pino";
import { afterEach, beforeAll, describe, expect } from "vitest";
import { unwrapDriverError, isDatabaseError, isDrizzleQueryError } from "../../src/db/failure.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { ConnectionFailed, getErrorKind } from "../../src/db/query.ts";
import { createInstrumentations } from "../../src/instrument.ts";

const { spans } = inMemoryTelemetry({ instrumentations: await createInstrumentations() });

// Requires pg after the helper's beforeAll starts the SDK, as the preload does.
// The instrumentation patches pg when pg is required after the SDK starts.
beforeAll(() => {
  createRequire(import.meta.url)("pg");
});

type Settings = { timeout: string; path: string };

let pools: Pools | undefined = undefined;

/** Clears the spans that creating the test's database recorded, then creates pools on it. */
function poolsFor(databaseUrl: string, options?: { connectionTimeoutMillis: number }): Pools {
  spans.reset();
  pools = createPools(
    { databaseUrl, readDatabaseUrl: databaseUrl },
    pino({ level: "silent" }),
    options,
  );

  return pools;
}

afterEach(async () => {
  await pools?.[Symbol.asyncDispose]();
  pools = undefined;
});

describe("createPools", () => {
  test("parses timestamptz as an Instant, date as a PlainDate, and int8 as a number", async ({
    databaseUrl,
  }) => {
    const { api } = poolsFor(databaseUrl);

    const { rows } = await api.query<{ at: unknown; night: unknown; total: unknown }>(
      "select timestamptz '2026-01-15 12:00:00.5+00' as at, date '2026-01-14' as night, count(*) as total from generate_series(1, 3)",
    );

    expect(rows[0]?.at).toEqual(Temporal.Instant.from("2026-01-15T12:00:00.5Z"));
    expect(rows[0]?.night).toEqual(Temporal.PlainDate.from("2026-01-14"));
    expect(rows[0]?.total).toBe(3);
  });

  test("parses numeric as a number, timestamp as a PlainDateTime, and time as a PlainTime", async ({
    databaseUrl,
  }) => {
    const { api } = poolsFor(databaseUrl);

    const { rows } = await api.query<{ mean: unknown; local: unknown; clock: unknown }>(
      "select avg(n) as mean, timestamp '2026-01-15 02:30:00.5' as local, time '02:30:00' as clock from generate_series(1, 4) as n",
    );

    expect(rows[0]?.mean).toBe(2.5);
    expect(rows[0]?.local).toEqual(Temporal.PlainDateTime.from("2026-01-15T02:30:00.5"));
    expect(rows[0]?.clock).toEqual(Temporal.PlainTime.from("02:30:00"));
  });

  test("leaves json and arrays to pg's parsers", async ({ databaseUrl }) => {
    const { api } = poolsFor(databaseUrl);

    const { rows } = await api.query<{ doc: unknown; list: unknown }>(
      `select '{"a": 1}'::jsonb as doc, array[1, 2] as list`,
    );

    expect(rows[0]).toEqual({ doc: { a: 1 }, list: [1, 2] });
  });

  test("rejects an int8 above 2^53 instead of rounding it", async ({ databaseUrl }) => {
    const { write } = poolsFor(databaseUrl);

    await expect(write.pool.query("select 9007199254740993::int8 as big")).rejects.toThrow(
      RangeError,
    );
  });

  test("sets statement_timeout and search_path on the query pools and leaves the write pool's defaults", async ({
    databaseUrl,
  }) => {
    const { write, api, agent } = poolsFor(databaseUrl);
    const settings = async (pool: Pools["api"]): Promise<Settings | undefined> =>
      (
        await pool.query<Settings>(
          "select current_setting('statement_timeout') as timeout, current_setting('search_path') as path",
        )
      ).rows[0];

    expect(await settings(api)).toEqual({ timeout: "10s", path: "derived" });
    expect(await settings(agent)).toEqual({ timeout: "15s", path: "derived" });
    const writes = await settings(write.pool);
    expect(writes?.timeout).toBe("0");
    expect(writes?.path).not.toBe("derived");
  });

  test("runs Drizzle on the write pool", async ({ databaseUrl }) => {
    const { write } = poolsFor(databaseUrl);

    const { rows } = await write.db.execute<{ one: number }>("select 1 as one");

    expect(rows).toEqual([{ one: 1 }]);
  });
});

/** Returns the error that `work` rejects with. */
const failureOf = async (work: Promise<unknown>): Promise<unknown> =>
  await work.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("ConnectionFailed", () => {
  // Port 1 is closed, so the OS refuses the connection.
  const CLOSED = "postgres://airway@127.0.0.1:1/airway";
  const refused = { reason: "connect_failed", cause: { code: "ECONNREFUSED" } };

  test.for<[string, (write: Pools["write"]) => Promise<unknown>]>([
    ["pool.query", async ({ pool }) => await pool.query("select 1")],
    ["pool.connect", async ({ pool }) => await pool.connect()],
    [
      "a Drizzle transaction",
      async ({ db }) => await db.transaction(async (tx) => await tx.execute("select 1")),
    ],
  ])("%s fails with ConnectionFailed when the database refuses the connection", async ([, run]) => {
    const { write } = poolsFor(CLOSED);

    const error = await failureOf(run(write));

    expect(error).toBeInstanceOf(ConnectionFailed);
    expect(error).toMatchObject(refused);
  });

  test("a Drizzle select fails with a DrizzleQueryError whose cause is ConnectionFailed", async () => {
    const { write } = poolsFor(CLOSED);

    const error = await failureOf(write.db.select({ one: sql`1` }).from(sql`pg_class`));

    expect(error).toBeInstanceOf(DrizzleQueryError);
    expect(unwrapDriverError(error)).toBeInstanceOf(ConnectionFailed);
    expect(unwrapDriverError(error)).toMatchObject(refused);
  });

  test("reports no_free_connection when a call times out while callers hold every connection", async ({
    databaseUrl,
  }) => {
    const { api } = poolsFor(databaseUrl, { connectionTimeoutMillis: 100 });
    api.options.max = 1;
    await api.query("select 1");
    const client = await api.connect();

    const waits = await Promise.all([failureOf(api.connect()), failureOf(api.query("select 1"))]);
    client.release();

    for (const error of waits) {
      expect(error).toBeInstanceOf(ConnectionFailed);
      expect(error).toMatchObject({ reason: "no_free_connection", message: "no free connection" });
    }

    expect((await api.query("select 1 as one")).rows).toEqual([{ one: 1 }]);
  });

  test("reports connect_failed when connection attempts to an unreachable database fill the pool", async () => {
    const { api } = poolsFor(CLOSED);
    api.options.max = 1;

    const waits = await Promise.all(
      Array.from({ length: 3 }, async () => await failureOf(api.connect())),
    );

    expect(waits).toMatchObject([refused, refused, refused]);
  });
});

describe("getErrorKind", () => {
  test("returns unavailable when the connection drops during a Drizzle transaction", async ({
    databaseUrl,
  }) => {
    const { write } = poolsFor(databaseUrl);

    const error = await failureOf(
      write.db.transaction(
        async (tx) => await tx.execute("select pg_terminate_backend(pg_backend_pid())"),
      ),
    );

    // The `select` fails with 57P01. Drizzle then runs `rollback` on the closed connection. The
    // rollback fails with a plain `Error` from pg, and Drizzle throws that error instead of the
    // 57P01 error.
    expect(unwrapDriverError(error)).not.toBeInstanceOf(DatabaseError);
    expect(unwrapDriverError(error)).toBeInstanceOf(Error);
    expect(getErrorKind(error)).toBe("unavailable");
  });
});

test("isDrizzleQueryError recognizes only Drizzle's error, and isDatabaseError recognizes only Postgres's error", async ({
  databaseUrl,
}) => {
  const { write } = poolsFor(databaseUrl);

  const error = await failureOf(write.db.execute("select * from no_such_table"));
  const cause = unwrapDriverError(error);

  expect(error).toBeInstanceOf(DrizzleQueryError);
  expect(cause).toBeInstanceOf(DatabaseError);
  expect([isDrizzleQueryError(error), isDatabaseError(error)]).toEqual([true, false]);
  expect([isDrizzleQueryError(cause), isDatabaseError(cause)]).toEqual([false, true]);
});

describe("pg spans", () => {
  /**
   * Returns the SQL text of each query span that the test recorded. Skips pool connect spans,
   * which have no SQL text.
   */
  const recordedText = (): unknown[] =>
    spans
      .getFinishedSpans()
      .filter((span) => span.kind === SpanKind.CLIENT && "db.query.text" in span.attributes)
      .map((span) => span.attributes["db.query.text"]);

  test("record SQL with its literals replaced by placeholders", async ({ databaseUrl }) => {
    const { api } = poolsFor(databaseUrl);

    await api.query("select n from generate_series(1, 9) as n where n > 5 and 'secret' <> ''");

    expect(recordedText()).toEqual([
      "select n from generate_series($1, $2) as n where n > $3 and $4 <> $5",
    ]);
  });

  test("record parameterized SQL as written, without its values", async ({ databaseUrl }) => {
    const { api } = poolsFor(databaseUrl);

    await api.query("select $1::text as label", ["secret"]);

    expect(recordedText()).toEqual(["select $1::text as label"]);
    const text = spans
      .getFinishedSpans()
      .flatMap((span) => Object.values(span.attributes))
      .map(String)
      .join("\n");
    expect(text).not.toContain("secret");
  });

  test("record blank text for SQL that doesn't parse", async ({ databaseUrl }) => {
    const { api } = poolsFor(databaseUrl);

    await expect(api.query("select 'secret' from")).rejects.toThrow();

    expect(recordedText()).toEqual([""]);
  });
});
