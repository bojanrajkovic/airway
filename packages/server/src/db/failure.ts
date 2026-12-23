// Recognizes and describes the errors that pg and Drizzle throw. Every ingest worker loads this module,
// so it imports only types from pg and Drizzle.
import type { DrizzleQueryError } from "drizzle-orm/errors";
import type { DatabaseError } from "pg";

/** Returns true for an error that Postgres sent. Postgres sets a severity and a code on every error. */
export const isDatabaseError = (error: unknown): error is DatabaseError =>
  error instanceof Error && "severity" in error && "code" in error;

/** Returns true for an error that Drizzle wrapped, which has the statement's `query` and `params`. */
export const isDrizzleQueryError = (error: unknown): error is DrizzleQueryError =>
  error instanceof Error && "query" in error && "params" in error;

/** Returns the error that Drizzle wrapped, or `error` itself when Drizzle didn't wrap it. */
export const unwrapDriverError = (error: unknown): unknown =>
  isDrizzleQueryError(error) ? error.cause : error;

/**
 * Returns the name, code, constraint, and message to log for the error from a failed database
 * statement. If the error has a cause, the result also includes those fields for the cause. The
 * result omits Drizzle's message and Postgres's `detail`, because both include the row's values.
 */
export function describeDatabaseFailure(error: unknown): object {
  const cause = unwrapDriverError(error);

  if (!(cause instanceof Error)) {
    return { name: typeof cause };
  }

  const { name, code, constraint, message }: Error & { code?: unknown; constraint?: unknown } =
    cause;

  return {
    name,
    code,
    constraint,
    message,
    // A pool's `ConnectionFailed` has pg's error as its cause.
    cause: cause.cause === undefined ? undefined : describeDatabaseFailure(cause.cause),
  };
}
