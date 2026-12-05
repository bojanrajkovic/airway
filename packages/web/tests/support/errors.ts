import { TRPCClientError } from "@trpc/client";

/** Returns the error that the API client throws for a response with `status` and a body that isn't a tRPC error. */
export function responseError(status: number): TRPCClientError<never> {
  return TRPCClientError.from(new Error(`HTTP ${String(status)}`), {
    meta: { response: new Response(null, { status }) },
  });
}
