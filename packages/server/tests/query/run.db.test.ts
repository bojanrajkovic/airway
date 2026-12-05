import { test } from "@airway/testing/postgres";
import { pino } from "pino";
import { afterEach, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { runStatements, type Statement } from "../../src/query/run.ts";
import type { AppContext } from "../../src/runtime/context.ts";
import { testContext } from "../support/context.ts";

let pools: Pools | undefined = undefined;

/**
 * Returns a context with the server's own pools. A pool reuses its one idle connection, so two
 * calls in a row use the same connection unless the first call destroyed it.
 */
function contextFor(databaseUrl: string): AppContext {
  pools = createPools({ databaseUrl }, pino({ level: "silent" }));

  return testContext({ db: pools });
}

afterEach(async () => {
  await pools?.[Symbol.asyncDispose]();
  pools = undefined;
});

const never = (): AbortSignal => new AbortController().signal;

/** Runs `statements` on the api pool and returns each statement's rows, or throws on an error. */
async function rowsOf(ctx: AppContext, ...statements: Statement[]): Promise<unknown[][][]> {
  const results = await runStatements(ctx, { pool: "api", statements, signal: never() });

  return results._unsafeUnwrap().map((result) => result.rows);
}

/** Returns the backend process ID of the api pool's connection. */
async function backendOf(ctx: AppContext): Promise<unknown> {
  const [rows] = await rowsOf(ctx, { text: "select pg_backend_pid()" });

  return rows?.[0]?.[0];
}

describe("runStatements", () => {
  test("returns each statement's rows as arrays, in order", async ({ databaseUrl }) => {
    const ctx = contextFor(databaseUrl);

    const rows = await rowsOf(
      ctx,
      { text: "select 1 as n, 'one' as n" },
      { text: "select $1::int4 + 1", values: [41] },
    );

    expect(rows).toEqual([[[1, "one"]], [[42]]]);
  });

  test("returns json, arrays, and intervals as the text Postgres prints", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);

    const rows = await rowsOf(ctx, {
      text: `select '{"a": 1}'::jsonb, array[1, 2], interval '90 minutes'`,
    });

    expect(rows).toEqual([[['{"a": 1}', "{1,2}", "01:30:00"]]]);
  });

  test("runs every statement of a call in one repeatable-read snapshot", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);

    const rows = await rowsOf(ctx, { text: "show transaction_isolation" });

    expect(rows).toEqual([[["repeatable read"]]]);
  });

  test("rejects a write and leaves the table unchanged", async ({ databaseUrl }) => {
    const ctx = contextFor(databaseUrl);
    await ctx.db.write.pool.query("create table if not exists public.scratch (n int)");

    const result = await runStatements(ctx, {
      pool: "api",
      statements: [{ text: "insert into public.scratch values (1) returning n" }],
      signal: never(),
    });

    expect(result._unsafeUnwrapErr()).toEqual({
      kind: "sql_error",
      message: "cannot execute INSERT in a read-only transaction",
    });
    expect(await rowsOf(ctx, { text: "select count(*) from public.scratch" })).toEqual([[[0]]]);
  });

  test("rejects a text that contains two statements", async ({ databaseUrl }) => {
    const ctx = contextFor(databaseUrl);

    const result = await runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select 1; select 2" }],
      signal: never(),
    });

    expect(result._unsafeUnwrapErr()).toEqual({
      kind: "sql_error",
      message: "cannot insert multiple commands into a prepared statement",
    });
  });

  test("resets a session setting and releases an advisory lock before the next call", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);

    const [first] = await rowsOf(ctx, {
      text: "select pg_backend_pid(), set_config('statement_timeout', '0', false), pg_advisory_lock(42)",
    });
    const [second] = await rowsOf(ctx, {
      text: `select pg_backend_pid(), current_setting('statement_timeout'),
               (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid())`,
    });

    expect(second).toEqual([[first?.[0]?.[0], "10s", 0]]);
  });

  test("returns timeout for a statement that runs too long, and reuses the connection", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);
    const backend = await backendOf(ctx);
    // Shortens the timeout on the pool's one connection, for this call only.
    await ctx.db.api.query("set statement_timeout = 100");

    const result = await runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select pg_sleep(5)" }],
      signal: never(),
    });

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "timeout" });
    expect(await backendOf(ctx)).toBe(backend);
  });

  test("cancels the statement when the signal aborts, and replaces the connection", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);
    const backend = await backendOf(ctx);

    const result = await runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select pg_sleep(30)" }],
      signal: AbortSignal.timeout(100),
    });

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    // Postgres ends the backend a moment after the client closes the socket.
    await expect
      .poll(async () => {
        const { rowCount } = await ctx.db.write.pool.query(
          "select pid from pg_stat_activity where pid = $1",
          [backend],
        );

        return rowCount;
      })
      .toBe(0);
    expect(await backendOf(ctx)).not.toBe(backend);
  });

  test("returns cancelled without connecting when the signal has already aborted", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);

    const result = await runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select 1" }],
      signal: AbortSignal.abort(),
    });

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    expect(ctx.db.api.totalCount).toBe(0);
  });

  test("returns cancelled for an abort while it waits for a connection, and frees the pool slot", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);
    const held = await Promise.all(
      Array.from({ length: ctx.db.api.options.max }, async () => await ctx.db.api.connect()),
    );
    const caller = new AbortController();

    const pending = runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select 1" }],
      signal: caller.signal,
    });
    caller.abort();

    expect((await pending)._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    for (const client of held) {
      client.release();
    }

    expect(await rowsOf(ctx, { text: "select 1" })).toEqual([[[1]]]);
  });

  test("returns unavailable when Postgres terminates the backend, and replaces the connection", async ({
    databaseUrl,
  }) => {
    const ctx = contextFor(databaseUrl);
    const backend = await backendOf(ctx);

    const pending = runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select pg_sleep(5)" }],
      signal: never(),
    });
    // Polls until the sleep is running, so the backend dies during the statement.
    await expect
      .poll(async () => {
        const { rows } = await ctx.db.write.pool.query(
          "select pg_terminate_backend(pid) from pg_stat_activity where pid = $1 and query like '%pg_sleep%'",
          [backend],
        );

        return rows.length;
      })
      .toBe(1);

    expect((await pending)._unsafeUnwrapErr()).toMatchObject({ kind: "unavailable" });
    expect(await backendOf(ctx)).not.toBe(backend);
  });

  test("returns unavailable when the database can't be reached", async () => {
    // Port 1 is closed, so the connection fails.
    const ctx = contextFor("postgres://airway:secret@127.0.0.1:1/airway");

    const result = await runStatements(ctx, {
      pool: "api",
      statements: [{ text: "select 1" }],
      signal: never(),
    });

    expect(result._unsafeUnwrapErr()).toMatchObject({ kind: "unavailable" });
  });
});
