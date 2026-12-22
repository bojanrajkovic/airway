import { TRPCError, type TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { Ran, RunRefused } from "../../db/run.ts";

type SqlErrorCode = "BAD_REQUEST" | "INTERNAL_SERVER_ERROR";

/**
 * Returns the function that maps a `RunRefused` to a tRPC code. `sqlError` is the code for a
 * statement that Postgres rejected. Pass `BAD_REQUEST` for SQL that the caller wrote, and
 * `INTERNAL_SERVER_ERROR` for SQL that the server compiled.
 */
export const runCode =
  (sqlError: SqlErrorCode) =>
  (refused: RunRefused): TRPC_ERROR_CODE_KEY => {
    switch (refused.kind) {
      case "sql_error":
        return sqlError;
      case "timeout":
        return "TIMEOUT";
      case "cancelled":
        return "CLIENT_CLOSED_REQUEST";
    }
  };

/**
 * Returns the result of a run whose SQL the server compiled. Throws a `TRPCError` for a
 * `RunRefused`. For a SQL error, tRPC sends Postgres's message to the client.
 */
export function resultOf<T>(outcome: Ran<T> | RunRefused): T {
  if (outcome.kind === "ran") {
    return outcome.result;
  }

  const code = runCode("INTERNAL_SERVER_ERROR")(outcome);

  throw outcome.kind === "sql_error"
    ? new TRPCError({ code, message: outcome.message })
    : new TRPCError({ code });
}
