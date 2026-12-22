import { DrizzleQueryError } from "drizzle-orm/errors";

/** Returns the error that Drizzle wrapped, or `error` itself when Drizzle didn't wrap it. */
export const driverError = (error: unknown): unknown =>
  error instanceof DrizzleQueryError ? error.cause : error;

/**
 * Returns the name, code, constraint, and message to log for the error from a failed database
 * statement. If the error has a cause, the result also includes those fields for the cause. The
 * result omits Drizzle's message and Postgres's `detail`, because both include the row's values.
 */
export function databaseFailure(error: unknown): object {
  const cause = driverError(error);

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
    cause: cause.cause === undefined ? undefined : databaseFailure(cause.cause),
  };
}
