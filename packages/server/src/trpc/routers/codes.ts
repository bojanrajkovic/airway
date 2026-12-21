import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { RunServiceError } from "../../history/run-service.ts";

/**
 * Returns the function that maps a run's error to a tRPC code. `sqlError` is the code for a
 * statement that Postgres rejected. Pass `BAD_REQUEST` for SQL that the caller wrote, and
 * `INTERNAL_SERVER_ERROR` for SQL that the server compiled.
 */
export const runCode =
  (sqlError: "BAD_REQUEST" | "INTERNAL_SERVER_ERROR") =>
  (error: RunServiceError): TRPC_ERROR_CODE_KEY => {
    switch (error.kind) {
      case "sql_error":
        return sqlError;
      case "timeout":
        return "TIMEOUT";
      case "cancelled":
        return "CLIENT_CLOSED_REQUEST";
      case "unavailable":
        return "SERVICE_UNAVAILABLE";
      case "code_collision":
        return "INTERNAL_SERVER_ERROR";
    }
  };
