// Creates the tRPC instance that every router builds on. docs/server.md (tRPC) describes procedures
// and errors.
import { transformer } from "@airway/contract/transformer";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { initTRPC, type TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import {
  ATTR_ERROR_TYPE,
  ATTR_RPC_METHOD,
  ATTR_RPC_SYSTEM_NAME,
  ATTR_TRPC_TYPE,
} from "../attributes.ts";
import { HistogramMetric } from "../metrics.ts";
import type { TrpcContext } from "./context.ts";

const t = initTRPC.context<TrpcContext>().create({ transformer });

const tracer = trace.getTracer("airway");

type CallAttributes = {
  [ATTR_RPC_SYSTEM_NAME]: "trpc";
  [ATTR_RPC_METHOD]: string;
  [ATTR_ERROR_TYPE]?: TRPCError["code"];
};

const callDuration = new HistogramMetric<CallAttributes>({
  meter: "airway/trpc",
  name: "rpc.server.call.duration",
  description: "How long each tRPC procedure took, by procedure and error type.",
  unit: "s",
});

// Returns the `error.type` attribute for a failed call, and an empty object for a successful call.
const failure = (
  result: { ok: true } | { ok: false; error: TRPCError },
): Pick<CallAttributes, typeof ATTR_ERROR_TYPE> =>
  result.ok ? {} : { [ATTR_ERROR_TYPE]: result.error.code };

/**
 * Runs each procedure in a span named `trpc.<path>` and records its duration. When a procedure
 * fails, the middleware records the tRPC code as `error.type`, and marks the span as an error only
 * when the code maps to a 5xx status. The middleware never records inputs, because they contain
 * queries and note text.
 */
const observed = t.middleware(async ({ path, type, ctx, next }) => {
  const attributes = { [ATTR_RPC_SYSTEM_NAME]: "trpc", [ATTR_RPC_METHOD]: path } as const;

  return await tracer.startActiveSpan(`trpc.${path}`, async (span) => {
    span.setAttributes({ ...attributes, [ATTR_TRPC_TYPE]: type });

    const result = await callDuration.time(
      async () => await next({ ctx: { log: ctx.log.child({ path }) } }),
      (settled) => ({ ...attributes, ...failure(settled) }),
    );

    span.setAttributes(failure(result));
    if (!result.ok && getHTTPStatusCodeFromError(result.error) >= 500) {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }

    span.end();

    return result;
  });
});

export const { router } = t;

/** Every procedure extends this one, which traces and times each call and logs under its path. */
export const procedure = t.procedure.use(observed);
