import { TRPCClientError } from "@trpc/client";

/** Reports a failed response from a route that isn't a tRPC procedure, such as `/recordings`. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Returns the HTTP status of the response that caused an `HttpError` or a tRPC client error.
 * Returns `undefined` for any other value, and when the request received no response. For a tRPC
 * error, the status comes from the procedure's own error when the server sent one, because a
 * batched response has one status for several calls.
 */
export function getHttpStatus(error: unknown): number | undefined {
  if (error instanceof HttpError) {
    return error.status;
  }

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
