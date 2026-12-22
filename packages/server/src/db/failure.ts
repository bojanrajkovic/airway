import { DrizzleQueryError } from "drizzle-orm/errors";

/** Returns the error that Drizzle wrapped, or `error` itself when Drizzle didn't wrap it. */
export const driverError = (error: unknown): unknown =>
  error instanceof DrizzleQueryError ? error.cause : error;

/**
 * Serializes the error of a failed database statement for a log line, as its name, code,
 * constraint, and message. Drizzle's message and Postgres's `detail` both include the row's values,
 * so the log omits them.
 */
export function databaseFailure(error: unknown): object {
  const cause = driverError(error);

  if (!(cause instanceof Error)) {
    return { name: typeof cause };
  }

  const { name, code, constraint, message }: Error & { code?: unknown; constraint?: unknown } =
    cause;

  return { name, code, constraint, message };
}
