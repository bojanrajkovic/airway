import { isSpanContextValid, trace } from "@opentelemetry/api";
import { pino, stdSerializers, type DestinationStream, type Logger } from "pino";
import type { LogLevel } from "./config.ts";
import { describeDatabaseFailure, isDatabaseError, isDrizzleQueryError } from "./db/failure.ts";

export type { Logger };

// Serializes a thrown error, which code logs under `err`. For a pg or Drizzle error, calls
// `describeDatabaseFailure`, because Drizzle's message and Postgres's `detail` include the row's
// values.
const serializeThrown = (error: unknown): unknown => {
  if (isDatabaseError(error) || isDrizzleQueryError(error)) {
    return describeDatabaseFailure(error);
  }

  return error instanceof Error ? stdSerializers.errWithCause(error) : error;
};

/**
 * Creates the root logger. It writes JSON to stdout and records each level by name, so log queries
 * can filter on levels. A line written inside a span carries that span's `trace_id` and `span_id`,
 * which link the line to its trace.
 */
export function createLogger(level: LogLevel, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: "airway" },
      formatters: { level: (label) => ({ level: label }) },
      serializers: { err: serializeThrown },
      mixin: () => {
        const span = trace.getActiveSpan()?.spanContext();

        return span !== undefined && isSpanContextValid(span)
          ? { trace_id: span.traceId, span_id: span.spanId }
          : {};
      },
    },
    destination,
  );
}
