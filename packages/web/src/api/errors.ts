import { TRPCClientError } from "@trpc/client";

/**
 * Returns the HTTP status of the response that caused a tRPC client error. Returns `undefined`
 * when the value isn't a tRPC client error or the request received no response. The status comes
 * from the procedure's own error when the server sent one, because a batched response has one
 * status for several calls.
 */
export function httpStatus(error: unknown): number | undefined {
  if (!(error instanceof TRPCClientError)) {
    return undefined;
  }

  const data: unknown = error.data;
  if (typeof data === "object" && data !== null && "httpStatus" in data) {
    return typeof data.httpStatus === "number" ? data.httpStatus : undefined;
  }

  const response = error.meta?.["response"];

  return response instanceof Response ? response.status : undefined;
}
