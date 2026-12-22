import { TRPCError } from "@trpc/server";
import type { Ran, RunRefused } from "../../db/run.ts";

/**
 * Returns the result of a run, or throws a `TRPCError` for a `RunRefused`. For a SQL error, tRPC
 * sends Postgres's message to the client with the code `sqlError`. Pass `BAD_REQUEST` for SQL that
 * the caller wrote. Use the default, `INTERNAL_SERVER_ERROR`, for SQL that the server compiled.
 */
export function resultOf<T>(
  outcome: Ran<T> | RunRefused,
  sqlError: "BAD_REQUEST" | "INTERNAL_SERVER_ERROR" = "INTERNAL_SERVER_ERROR",
): T {
  switch (outcome.kind) {
    case "ran":
      return outcome.result;
    case "sql_error":
      throw new TRPCError({ code: sqlError, message: outcome.message });
    case "timeout":
      throw new TRPCError({ code: "TIMEOUT" });
    case "cancelled":
      throw new TRPCError({ code: "CLIENT_CLOSED_REQUEST" });
  }
}
