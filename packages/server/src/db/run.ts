// Runs read-only SQL for builder queries and raw SQL. docs/query.md (Running SQL) describes the
// transaction, cancellation, and the errors.
import { trace } from "@opentelemetry/api";
import pg from "pg";
import type { Cell } from "@airway/contract/api/query";
import { ATTR_DB_CLIENT_CONNECTION_POOL_NAME } from "../attributes.ts";
import type { Logger } from "../logger.ts";
import { currentSpan } from "../telemetry.ts";
import { cellTypes } from "./pools.ts";
import { ConnectionFailed, errorKind, isPlainError } from "./query.ts";

export type Statement = { text: string; values?: unknown[] };

/** Names a pool that runs queries. Each has its own statement timeout. */
export type QueryPool = "api" | "agent";

/** Holds the rows of one statement, each an array with one cell per field. */
export type StatementResult = pg.QueryArrayResult<Cell[]>;

/** Holds the result of a run that succeeded. */
export type Ran<T> = { kind: "ran"; result: T };

/** Holds one result per statement. For two statements, `results` is a pair. */
export type Results<S extends readonly Statement[]> = {
  kind: "ran";
  results: { [K in keyof S]: StatementResult };
};

/** Reports why a run has no result. `QueryRunner` logs each `RunRefused` before returning it. */
export type RunRefused =
  /**
   * Postgres rejected or failed a statement, or returned a value that its type can't represent.
   * `message` is safe to show to the caller. `code` is Postgres's SQLSTATE. It's undefined when the
   * error is about a value that its type can't represent.
   */
  | { kind: "sql_error"; code: string | undefined; message: string }
  /** A statement ran past the pool's statement timeout. */
  | { kind: "timeout" }
  /** The caller's signal aborted. */
  | { kind: "cancelled" };

// Postgres reports a statement timeout with this code.
const QUERY_CANCELED = "57014";

/**
 * Returns the `RunRefused` for a cancelled statement, a timeout, or an error in the SQL or its values.
 * Throws `ConnectionFailed` if the connection closed. Rethrows any other error unchanged, such as
 * Postgres's own error when the database is unavailable, or a `TypeError` from a bug in airway.
 */
export function classify(error: unknown, aborted: boolean): RunRefused {
  if (aborted) {
    return { kind: "cancelled" };
  }

  if (error instanceof pg.DatabaseError) {
    if (error.code === QUERY_CANCELED) {
      return { kind: "timeout" };
    }

    if (errorKind(error) === "unavailable") {
      throw error;
    }

    return { kind: "sql_error", code: error.code, message: error.message };
  }

  // A parser in pools.ts throws this for a value that its type can't represent, such as
  // `infinity`. Casting the column to text returns the value as text.
  if (error instanceof RangeError) {
    return { kind: "sql_error", code: undefined, message: error.message };
  }

  if (isPlainError(error)) {
    throw new ConnectionFailed("connection_lost", { cause: error });
  }

  throw error;
}

/**
 * Wraps `sql` so that it returns at most `cap + 1` rows. The newlines keep a trailing `--` comment
 * in `sql` from commenting out the limit.
 */
export const wrapStatement = (sql: string, cap: number): string =>
  `select * from (\n${sql}\n) q limit ${String(cap + 1)}`;

export type Capped<Row> = { rows: Row[]; truncated: boolean };

/** Keeps the first `cap` rows. `truncated` is true when there were more. */
export const capRows = <Row>(rows: Row[], cap: number): Capped<Row> =>
  rows.length > cap ? { rows: rows.slice(0, cap), truncated: true } : { rows, truncated: false };

// Matches the SQLSTATE codes that mean a problem with the server or its setup:
// - Class 53: the server ran out of a resource, such as memory or disk space.
// - Class 58: a system error, such as a failed file read.
// - Class XX: an internal error, such as corrupt data.
// - 42501: the database user lacks a permission.
const SERVER_PROBLEM = /^(?:53|58|XX|42501)/v;

// Matches the SQLSTATE codes for broken SQL:
// - Class 42: a syntax error, or a name that doesn't exist.
// - Class 3F: a missing schema.
const BROKEN_SQL = /^(?:42|3F)/v;

type SqlErrorLevel = "error" | "info";

/**
 * Returns the log level for a `sql_error` with this `code`. The level is `error` when
 * `SERVER_PROBLEM` matches the code, and `brokenSqlLevel` when `BROKEN_SQL` matches it. For any
 * other code, the level is `info`, because a value in the caller's input can cause the error.
 */
export function sqlErrorLevel(
  code: string | undefined,
  brokenSqlLevel: SqlErrorLevel,
): SqlErrorLevel {
  if (SERVER_PROBLEM.test(code ?? "")) {
    return "error";
  }

  return BROKEN_SQL.test(code ?? "") ? brokenSqlLevel : "info";
}

function logRefused(log: Logger, refused: RunRefused, brokenSqlLevel: SqlErrorLevel): void {
  switch (refused.kind) {
    case "sql_error":
      log[sqlErrorLevel(refused.code, brokenSqlLevel)](
        { code: refused.code, reason: refused.message },
        "statement failed",
      );
      break;
    case "cancelled":
      log.info("query cancelled");
      break;
    case "timeout":
      log.warn("statement timed out");
      break;
  }
}

// Reads the signal through a call, because TypeScript narrows `signal.aborted` to false after one
// check and keeps it narrowed across an await.
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/** Borrows a connection from `pool`, or returns undefined once `signal` aborts. */
async function borrow(pool: pg.Pool, signal: AbortSignal): Promise<pg.PoolClient | undefined> {
  if (isAborted(signal)) {
    return undefined;
  }

  const connecting = pool.connect();
  const waiting = new AbortController();
  const aborted = new Promise<undefined>((resolve) => {
    const onAbort = (): void => {
      resolve(undefined);
    };

    // Aborting `waiting` removes the listener, so a long-lived signal doesn't collect one per call.
    signal.addEventListener("abort", onAbort, { once: true, signal: waiting.signal });
  });

  try {
    const client = await Promise.race([connecting, aborted]);
    if (client !== undefined && !isAborted(signal)) {
      return client;
    }
  } finally {
    waiting.abort();
  }

  // The pool can't withdraw a connection request, so release the connection when it arrives.
  void connecting.then(
    (late) => {
      late.release();
    },
    () => undefined,
  );

  return undefined;
}

/**
 * Runs `statements` on `client` in a read-only transaction, rolls back, and releases `client`.
 * When `signal` aborts, closes the connection, so Postgres ends the running statement.
 */
async function transact(
  client: pg.PoolClient,
  { statements, signal }: { statements: readonly Statement[]; signal: AbortSignal },
): Promise<Results<readonly Statement[]> | RunRefused> {
  // The abort listener runs outside this call's context, so take the span now.
  const span = trace.getActiveSpan();
  // If a statement is running, `client.end()` destroys the socket, so `client.query` rejects at once.
  const close = (): void => {
    span?.addEvent("query.connection_closed");
    void client.end();
  };

  signal.addEventListener("abort", close, { once: true });

  let healthy = true;
  try {
    // Repeatable read gives every statement of the call the same snapshot.
    await client.query("begin read only isolation level repeatable read");

    const results: StatementResult[] = [];
    for (const { text, values = [] } of statements) {
      if (isAborted(signal)) {
        return { kind: "cancelled" };
      }

      // The extended protocol rejects a text that contains more than one statement. pg reads
      // `queryMode`, but @types/pg doesn't declare it.
      const config: pg.QueryArrayConfig & { queryMode: "extended" } = {
        text,
        values,
        // Two columns of a result may share a name, so a row is an array instead of an object.
        rowMode: "array",
        queryMode: "extended",
        types: cellTypes,
      };
      results.push(await client.query<Cell[]>(config));
    }

    return isAborted(signal) ? { kind: "cancelled" } : { kind: "ran", results };
  } catch (error) {
    return classify(error, isAborted(signal));
  } finally {
    signal.removeEventListener("abort", close);

    try {
      await client.query("rollback");
      // Releases session state that a rollback leaves in place, such as an advisory lock.
      await client.query("discard all");
    } catch {
      healthy = false;
    }

    // `true` removes the connection from the pool. The connection is unusable if an abort
    // closed it or if a reset query failed.
    client.release(isAborted(signal) || !healthy);
  }
}

/** Runs statements on one read pool. A service takes a `QueryRunner` instead of the pools. */
export class QueryRunner {
  private readonly logger: Logger;

  constructor(
    private readonly pool: pg.Pool,
    private readonly name: QueryPool,
    logger: Logger,
  ) {
    this.logger = logger.child({ module: "query", pool: name });
  }

  /**
   * Runs `statements` in order on one connection, inside a read-only transaction that always rolls
   * back. Returns all of each statement's rows, as arrays of cells. To cap the rows, use
   * `wrapStatement` and `capRows`. Records the pool's name on the caller's span.
   *
   * When `signal` aborts, `run` closes the connection and returns `cancelled`. Postgres ends the
   * running statement within about a second.
   *
   * `run` logs each `RunRefused` that it returns. When the database is unavailable, it throws
   * without logging, and the code that catches the error logs it.
   *
   * `brokenSqlLevel` is the log level for a syntax error or a missing table. It defaults to `error`,
   * because airway writes most statements itself. Pass `info` when a person or an agent wrote the SQL,
   * or when the table can be missing.
   */
  async run<const S extends readonly Statement[]>(
    statements: S,
    signal: AbortSignal,
    { brokenSqlLevel = "error" }: { brokenSqlLevel?: SqlErrorLevel } = {},
  ): Promise<Results<S> | RunRefused> {
    currentSpan().setAttribute(ATTR_DB_CLIENT_CONNECTION_POOL_NAME, this.name);

    const client = await borrow(this.pool, signal);
    const outcome =
      client === undefined
        ? ({ kind: "cancelled" } as const)
        : await transact(client, { statements, signal });

    if (outcome.kind !== "ran") {
      logRefused(this.logger, outcome, brokenSqlLevel);

      return outcome;
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- transact returns one result per statement
    return outcome as Results<S>;
  }
}
