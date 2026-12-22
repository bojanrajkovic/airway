// Classifies the errors that pg and Drizzle throw.
import { DrizzleQueryError } from "drizzle-orm/errors";
import pg from "pg";
import { driverError } from "./failure.ts";

/** Matches a client or a pool. Both run each statement on one connection. */
export type Queryable = Pick<pg.ClientBase, "query">;

const CONNECTION_MESSAGES = {
  no_free_connection: "no free connection",
  connect_failed: "database connection failed",
  connection_lost: "database connection lost",
};

/**
 * Reports that a call has no working connection to the database. `cause` is pg's error. `reason`
 * is one of these:
 *
 * - `no_free_connection`: the call timed out while other callers held every connection in the
 *   pool. The database can still be reachable.
 * - `connect_failed`: the pool couldn't connect to the database.
 * - `connection_lost`: the connection closed while `QueryRunner` ran a statement on it.
 */
export class ConnectionFailed extends Error {
  // Without this, `name` is "Error", and `databaseFailure` returns `name` for the log.
  override readonly name = "ConnectionFailed";
  readonly kind = "unavailable";

  constructor(
    readonly reason: keyof typeof CONNECTION_MESSAGES,
    options: ErrorOptions,
  ) {
    super(CONNECTION_MESSAGES[reason], options);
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

type Tagged = { kind: string };

/** Returns true for an object with a `kind`, such as a named outcome or one of airway's errors. */
export const isTagged = (value: unknown): value is Tagged =>
  typeof value === "object" && value !== null && "kind" in value && typeof value.kind === "string";

/**
 * Returns true when a system call on a socket caused the error, such as `ECONNRESET`. Node sets
 * `path` on an error from opening or listing a file, so an error with a `path` isn't a socket error.
 */
const isSocketError = (error: Error): boolean =>
  "code" in error && "syscall" in error && !("path" in error);

/**
 * Returns true for a plain `Error`, which is an instance of `Error` itself and not of a subclass. pg
 * and Node's sockets throw a plain `Error` when a connection closes during a statement. The
 * error from a bug in airway is usually an instance of a subclass, such as `TypeError`.
 */
export const isPlainError = (error: unknown): boolean =>
  error instanceof Error && error.constructor === Error;

/**
 * Returns the name that spans, metrics, and responses use for a thrown error. If Drizzle wrapped the
 * error, returns the name for the original error.
 *
 * The name is:
 *
 * - the error's `kind`, if it has one
 * - `unavailable`, for a Postgres error or a socket error that means the database is unavailable
 * - `unavailable`, for a Drizzle statement that failed with a plain `Error`, which pg throws for a
 *   dropped connection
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

  const unavailable =
    cause instanceof pg.DatabaseError
      ? UNAVAILABLE.test(cause.code ?? "")
      : (error instanceof DrizzleQueryError && isPlainError(cause)) || isSocketError(cause);

  return unavailable ? "unavailable" : cause.constructor.name;
}
