// Runs read-only SQL for builder queries and raw SQL. docs/query.md (Running SQL) describes the
// transaction, cancellation, and the errors.
import { trace } from "@opentelemetry/api";
import { err, ok, ResultAsync, type Result } from "neverthrow";
import pg from "pg";
import type { Cell } from "@airway/contract/api/query";
import { ATTR_DB_CLIENT_CONNECTION_POOL_NAME } from "../attributes.ts";
import type { Logger } from "../logger.ts";
import { currentSpan } from "../telemetry.ts";
import { cellTypes } from "./pools.ts";

// pg sets this on a connected client, but @types/pg doesn't declare it.
declare module "pg" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- only an interface merges with pg's ClientBase class
  interface ClientBase {
    /** Identifies the Postgres backend process behind the connection. */
    processID: number;
  }
}

export type Statement = { text: string; values?: unknown[] };

/** Names a pool that runs queries. Each has its own statement timeout. */
export type QueryPool = "api" | "agent";

/** Holds the rows of one statement, each an array with one cell per field. */
export type StatementResult = pg.QueryArrayResult<Cell[]>;

export type RunError =
  /** Postgres rejected or failed a statement. `message` is safe to show to the caller. */
  | { kind: "sql_error"; message: string }
  /** A statement ran past the pool's statement timeout. */
  | { kind: "timeout" }
  /** The caller's signal aborted. */
  | { kind: "cancelled" }
  /** The database couldn't be reached, or the connection failed. */
  | { kind: "unavailable"; cause: unknown };

// Postgres reports a statement timeout and pg_cancel_backend with this code.
const QUERY_CANCELED = "57014";
// Class 08 is a connection failure. 57P is a server shutdown or a terminated backend.
const CONNECTION_LOST = /^(?:08|57P)/v;

/** Returns the `RunError` for an error that a statement threw. */
export function classify(error: unknown, aborted: boolean): RunError {
  if (aborted) {
    return { kind: "cancelled" };
  }

  if (error instanceof pg.DatabaseError) {
    if (error.code === QUERY_CANCELED) {
      return { kind: "timeout" };
    }

    return CONNECTION_LOST.test(error.code ?? "")
      ? { kind: "unavailable", cause: error }
      : { kind: "sql_error", message: error.message };
  }

  // A parser in pools.ts throws this for a value that its type can't represent, such as
  // `infinity`. Casting the column to text returns the value as text.
  if (error instanceof RangeError) {
    return { kind: "sql_error", message: error.message };
  }

  return { kind: "unavailable", cause: error };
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

function logError(log: Logger, error: RunError): void {
  switch (error.kind) {
    case "sql_error":
      log.info({ reason: error.message }, "statement failed");
      break;
    case "cancelled":
      log.info("query cancelled");
      break;
    case "timeout":
      log.warn("statement timed out");
      break;
    case "unavailable":
      log.error({ err: error.cause }, "database unavailable");
      break;
  }
}

// Reads the signal through a call, because TypeScript narrows `signal.aborted` to false after one
// check and keeps it narrowed across an await.
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/** Borrows a connection from `pool`, or returns `cancelled` once `signal` aborts. */
async function borrow(
  pool: pg.Pool,
  signal: AbortSignal,
): Promise<Result<pg.PoolClient, RunError>> {
  if (isAborted(signal)) {
    return err({ kind: "cancelled" });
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
      return ok(client);
    }
  } catch (cause) {
    return err({ kind: "unavailable", cause });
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

  return err({ kind: "cancelled" });
}

/**
 * Runs `statements` on `client` in a read-only transaction, rolls back, and releases `client`.
 * Cancels the running statement through `cancelPool` when `signal` aborts.
 */
async function transact(
  client: pg.PoolClient,
  cancelPool: pg.Pool,
  log: Logger,
  { statements, signal }: { statements: readonly Statement[]; signal: AbortSignal },
): Promise<Result<StatementResult[], RunError>> {
  // The abort listener runs outside this call's context, so take the span now.
  const span = trace.getActiveSpan();
  const { processID } = client;
  // Holds the cancel query once the signal aborts.
  const cancels: Promise<void>[] = [];
  const sendCancel = (): void => {
    span?.addEvent("query.cancel_sent");
    cancels.push(
      cancelPool.query("select pg_cancel_backend($1)", [processID]).then(
        () => undefined,
        (error: unknown) => {
          // The statement then runs until it finishes or times out.
          log.warn({ err: error }, "couldn't send the cancel");
        },
      ),
    );
  };

  signal.addEventListener("abort", sendCancel, { once: true });

  let healthy = true;
  try {
    // Repeatable read gives every statement of the call the same snapshot.
    await client.query("begin read only isolation level repeatable read");

    const results: StatementResult[] = [];
    for (const { text, values = [] } of statements) {
      // Postgres drops a cancel that arrives between statements, so check before each one.
      if (isAborted(signal)) {
        return err({ kind: "cancelled" });
      }

      // The extended protocol rejects a text that contains more than one statement. pg reads
      // `queryMode`, but @types/pg doesn't declare it.
      const config: pg.QueryArrayConfig & { queryMode: "extended" } = {
        text,
        values,
        rowMode: "array",
        queryMode: "extended",
        types: cellTypes,
      };
      results.push(await client.query<Cell[]>(config));
    }

    return isAborted(signal) ? err({ kind: "cancelled" }) : ok(results);
  } catch (error) {
    return err(classify(error, isAborted(signal)));
  } finally {
    signal.removeEventListener("abort", sendCancel);
    // Until the cancel query returns, the cancel could still reach this connection.
    await Promise.all(cancels);

    try {
      await client.query("rollback");
      // Releases session state that a rollback leaves in place, such as an advisory lock.
      await client.query("discard all");
    } catch {
      healthy = false;
    }

    // `true` destroys the connection. After an abort, a late cancel could hit its next query.
    client.release(isAborted(signal) || !healthy);
  }
}

/** Resolves to one result per statement, so a call with two statements returns a pair. */
type Results<S extends readonly Statement[]> = { [K in keyof S]: StatementResult };

/** Runs statements on one read pool. A service takes a `QueryRunner` instead of the pools. */
export class QueryRunner {
  private readonly logger: Logger;

  /** `run` sends `pg_cancel_backend` through `cancels` when the caller's signal aborts. */
  constructor(
    private readonly pool: pg.Pool,
    private readonly name: QueryPool,
    logger: Logger,
    private readonly cancels: pg.Pool,
  ) {
    this.logger = logger.child({ module: "query", pool: name });
  }

  /**
   * Runs `statements` in order on one connection, inside a read-only transaction that always rolls
   * back. Returns all of each statement's rows, as arrays of cells. To cap the rows, use
   * `wrapStatement` and `capRows`. Records the pool's name on the caller's span.
   *
   * When `signal` aborts, `run` cancels the running statement and returns `cancelled`.
   */
  run<const S extends readonly Statement[]>(
    statements: S,
    signal: AbortSignal,
  ): ResultAsync<Results<S>, RunError> {
    currentSpan().setAttribute(ATTR_DB_CLIENT_CONNECTION_POOL_NAME, this.name);

    return (
      new ResultAsync(borrow(this.pool, signal))
        .andThen(
          (client) =>
            new ResultAsync(transact(client, this.cancels, this.logger, { statements, signal })),
        )
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- transact returns one result per statement
        .map((results) => results as Results<S>)
        .orTee((error) => {
          logError(this.logger, error);
        })
    );
  }
}
