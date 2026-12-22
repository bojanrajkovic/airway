// Runs statements for callers that chain them with andThen, and names thrown errors.
import { ResultAsync } from "neverthrow";
import { DrizzleQueryError } from "drizzle-orm/errors";
import pg from "pg";
import type { Tagged } from "../telemetry.ts";
import { driverError } from "./failure.ts";

/** Reports a statement that failed. `cause` is the error that pg threw. */
export type QueryError = { kind: "query_failed"; cause: unknown };

/** Matches a client or a pool. Both run each statement on one connection. */
export type Queryable = Pick<pg.ClientBase, "query">;

/** Runs `text` with `values` on `client` and returns `query_failed` when the statement fails. */
export const query = <R extends pg.QueryResultRow = pg.QueryResultRow>(
  client: Queryable,
  text: string,
  values: unknown[] = [],
): ResultAsync<pg.QueryResult<R>, QueryError> =>
  ResultAsync.fromPromise(client.query<R>(text, values), (cause): QueryError => ({
    kind: "query_failed",
    cause,
  }));

/**
 * A pool throws this error when it can't provide a connection. `cause` is pg's error.
 *
 * `reason` is `no_free_connection` when the call timed out while other callers held every
 * connection in the pool. The database can still be reachable in that case. `reason` is
 * `connect_failed` when the pool couldn't connect to the database.
 */
export class ConnectionFailed extends Error {
  // Without this, `name` is "Error", and `databaseFailure` returns `name` for the log.
  override readonly name = "ConnectionFailed";
  readonly kind = "unavailable";

  constructor(
    readonly reason: "connect_failed" | "no_free_connection",
    options: ErrorOptions,
  ) {
    super(
      reason === "no_free_connection" ? "no free connection" : "database connection failed",
      options,
    );
  }
}

// Matches the SQLSTATE codes that mean the database is unavailable:
// - Class 08: the connection failed.
// - 53300: the server ran out of connection slots. The rest of class 53 includes out-of-memory and
//   disk-full errors, which one heavy query can cause.
// - 57P: the server shut down or terminated the backend. The rest of class 57 includes a statement
//   timeout, which isn't a failure of the database.
// - Class 40: a standby cancelled a query that blocked it from replaying a change from the primary,
//   such as the schema rename at the end of a rebuild.
const UNAVAILABLE = /^(?:08|53300|57P|40)/v;

const isTagged = (error: unknown): error is Tagged =>
  typeof error === "object" && error !== null && "kind" in error && typeof error.kind === "string";

/**
 * Returns true when a system call on a socket caused the error, such as `ECONNRESET`. Node sets
 * `path` on an error from opening or listing a file, so an error with a `path` isn't a socket error.
 */
const isSocketError = (error: Error): boolean =>
  "code" in error && "syscall" in error && !("path" in error);

/**
 * Returns the name that spans, metrics, and responses use for a thrown error. If Drizzle wrapped the
 * error, returns the name for the original error.
 *
 * The name is:
 *
 * - the error's `kind`, if it has one
 * - `unavailable`, for a Postgres error or a socket error that means the database is unavailable
 * - `unavailable`, for a Drizzle statement that failed with a non-Postgres error, such as pg's error
 *   for a dropped connection
 * - the error's class name, such as `TypeError`, for any other error
 */
export function errorKind(error: unknown): string {
  const cause = driverError(error);
  if (isTagged(cause)) {
    return cause.kind;
  }

  if (!(cause instanceof Error)) {
    return typeof cause;
  }

  // pg throws a plain `Error` when a connection drops during a statement.
  const unavailable =
    cause instanceof pg.DatabaseError
      ? UNAVAILABLE.test(cause.code ?? "")
      : error instanceof DrizzleQueryError || isSocketError(cause);

  return unavailable ? "unavailable" : cause.constructor.name;
}

/** Pairs a thrown error with its `errorKind`, for callers that chain ingest's steps with andThen. */
export type ThrownError = { kind: string; cause: unknown };

export const thrown = (cause: unknown): ThrownError => ({ kind: errorKind(cause), cause });
