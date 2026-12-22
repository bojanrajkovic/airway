import { test } from "@airway/testing/postgres";
import { pino } from "pino";
import { afterEach, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryRunner, type Statement } from "../../src/db/run.ts";

type Harness = { db: Pools; runner: QueryRunner; lines: unknown[] };

let pools: Pools | undefined = undefined;

/**
 * Returns the server's own pools and a runner that reads from the api pool. A pool reuses its
 * one idle connection, so two calls in a row use the same connection unless the first call destroyed
 * it. `lines` collects each line that the runner logs.
 */
function harness(databaseUrl: string, options?: { connectionTimeoutMillis: number }): Harness {
  const lines: unknown[] = [];
  const logger = pino({ level: "info" }, { write: (line) => lines.push(JSON.parse(line)) });
  const db = createPools({ databaseUrl, readDatabaseUrl: databaseUrl }, logger, options);
  pools = db;

  return { db, runner: new QueryRunner(db.api, "api", logger), lines };
}

afterEach(async () => {
  await pools?.[Symbol.asyncDispose]();
  pools = undefined;
});

const never = (): AbortSignal => new AbortController().signal;

/** Runs `statements` and returns each statement's rows, or throws on an error. */
async function rowsOf(runner: QueryRunner, ...statements: Statement[]): Promise<unknown[][][]> {
  const results = await runner.run(statements, never());

  return results._unsafeUnwrap().map((result) => result.rows);
}

/** Returns the backend process ID of the api pool's connection. */
async function backendOf(runner: QueryRunner): Promise<unknown> {
  const [rows] = await rowsOf(runner, { text: "select pg_backend_pid()" });

  return rows?.[0]?.[0];
}

describe("QueryRunner.run", () => {
  test("returns each statement's rows as arrays, in order", async ({ databaseUrl }) => {
    const { runner } = harness(databaseUrl);

    const rows = await rowsOf(
      runner,
      { text: "select 1 as n, 'one' as n" },
      { text: "select $1::int4 + 1", values: [41] },
    );

    expect(rows).toEqual([[[1, "one"]], [[42]]]);
  });

  test("returns json, arrays, and intervals as the text Postgres prints", async ({
    databaseUrl,
  }) => {
    const { runner } = harness(databaseUrl);

    const rows = await rowsOf(runner, {
      text: `select '{"a": 1}'::jsonb, array[1, 2], interval '90 minutes'`,
    });

    expect(rows).toEqual([[['{"a": 1}', "{1,2}", "01:30:00"]]]);
  });

  test("runs every statement of a call in one repeatable-read snapshot", async ({
    databaseUrl,
  }) => {
    const { runner } = harness(databaseUrl);

    const rows = await rowsOf(runner, { text: "show transaction_isolation" });

    expect(rows).toEqual([[["repeatable read"]]]);
  });

  test("rejects a write and leaves the table unchanged", async ({ databaseUrl }) => {
    const { db, runner } = harness(databaseUrl);
    await db.write.pool.query("create table if not exists public.scratch (n int)");

    const result = await runner.run(
      [{ text: "insert into public.scratch values (1) returning n" }],
      never(),
    );

    expect(result._unsafeUnwrapErr()).toEqual({
      kind: "sql_error",
      message: "cannot execute INSERT in a read-only transaction",
    });
    expect(await rowsOf(runner, { text: "select count(*) from public.scratch" })).toEqual([[[0]]]);
  });

  test("rejects a text that contains two statements", async ({ databaseUrl }) => {
    const { runner } = harness(databaseUrl);

    const result = await runner.run([{ text: "select 1; select 2" }], never());

    expect(result._unsafeUnwrapErr()).toEqual({
      kind: "sql_error",
      message: "cannot insert multiple commands into a prepared statement",
    });
  });

  test("resets a session setting and releases an advisory lock before the next call", async ({
    databaseUrl,
  }) => {
    const { runner } = harness(databaseUrl);

    const [first] = await rowsOf(runner, {
      text: "select pg_backend_pid(), set_config('statement_timeout', '0', false), pg_advisory_lock(42)",
    });
    const [second] = await rowsOf(runner, {
      text: `select pg_backend_pid(), current_setting('statement_timeout'),
               (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid())`,
    });

    expect(second).toEqual([[first?.[0]?.[0], "10s", 0]]);
  });

  test("returns timeout for a statement that runs too long, and reuses the connection", async ({
    databaseUrl,
  }) => {
    const { db, runner } = harness(databaseUrl);
    const backend = await backendOf(runner);
    // Shortens the timeout on the pool's one connection, for this call only.
    await db.api.query("set statement_timeout = 100");

    const result = await runner.run([{ text: "select pg_sleep(5)" }], never());

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "timeout" });
    expect(await backendOf(runner)).toBe(backend);
  });

  test("cancels the statement when the signal aborts, and replaces the connection", async ({
    databaseUrl,
  }) => {
    const { db, runner } = harness(databaseUrl);
    const backend = await backendOf(runner);

    const result = await runner.run([{ text: "select pg_sleep(30)" }], AbortSignal.timeout(100));

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    // Postgres checks for a closed connection once a second, so the backend can take up to a second
    // to exit.
    await expect
      .poll(
        async () => {
          const { rowCount } = await db.write.pool.query(
            "select pid from pg_stat_activity where pid = $1",
            [backend],
          );

          return rowCount;
        },
        { timeout: 2_000 },
      )
      .toBe(0);
    expect(await backendOf(runner)).not.toBe(backend);
  });

  test("returns cancelled without connecting when the signal has already aborted", async ({
    databaseUrl,
  }) => {
    const { db, runner } = harness(databaseUrl);

    const result = await runner.run([{ text: "select 1" }], AbortSignal.abort());

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    expect(db.api.totalCount).toBe(0);
  });

  test("returns cancelled for an abort while it waits for a connection, and frees the pool slot", async ({
    databaseUrl,
  }) => {
    const { db, runner } = harness(databaseUrl);
    const held = await Promise.all(
      Array.from({ length: db.api.options.max }, async () => await db.api.connect()),
    );
    const caller = new AbortController();

    const pending = runner.run([{ text: "select 1" }], caller.signal);
    caller.abort();

    expect((await pending)._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    for (const client of held) {
      client.release();
    }

    expect(await rowsOf(runner, { text: "select 1" })).toEqual([[[1]]]);
  });

  test("returns unavailable when Postgres terminates the backend, and replaces the connection", async ({
    databaseUrl,
  }) => {
    const { db, runner } = harness(databaseUrl);
    const backend = await backendOf(runner);

    const pending = runner.run([{ text: "select pg_sleep(5)" }], never());
    // Polls until the sleep is running, so the backend dies during the statement.
    await expect
      .poll(async () => {
        const { rows } = await db.write.pool.query(
          "select pg_terminate_backend(pid) from pg_stat_activity where pid = $1 and query like '%pg_sleep%'",
          [backend],
        );

        return rows.length;
      })
      .toBe(1);

    expect((await pending)._unsafeUnwrapErr()).toMatchObject({ kind: "unavailable" });
    expect(await backendOf(runner)).not.toBe(backend);
  });

  test("returns unavailable when the database can't be reached", async () => {
    // Port 1 is closed, so the connection fails.
    const { runner, lines } = harness("postgres://airway:secret@127.0.0.1:1/airway");

    const result = await runner.run([{ text: "select 1" }], never());

    expect(result._unsafeUnwrapErr()).toMatchObject({ kind: "unavailable" });
    expect(lines).toMatchObject([{ msg: "database unavailable" }]);
  });

  test('returns unavailable and logs "no free connection" when callers hold every connection', async ({
    databaseUrl,
  }) => {
    const { db, runner, lines } = harness(databaseUrl, { connectionTimeoutMillis: 200 });
    db.api.options.max = 1;
    const held = await db.api.connect();

    const result = await runner.run([{ text: "select 1" }], never());
    held.release();

    expect(result._unsafeUnwrapErr()).toMatchObject({ kind: "unavailable" });
    expect(lines).toMatchObject([{ msg: "no free connection" }]);
  });
});
