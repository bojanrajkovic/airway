import { Writable } from "node:stream";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { trace } from "@opentelemetry/api";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LogLevel } from "../src/config.ts";
import { createLogger, type Logger } from "../src/logger.ts";

inMemoryTelemetry();

describe("createLogger", () => {
  /** Runs `write` on a new logger and returns the JSON line it wrote. */
  function logLine(write: (log: Logger) => void): Record<string, unknown> {
    let line = "";
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        line += chunk.toString();
        done();
      },
    });
    write(createLogger(LogLevel.Info, sink));

    return z.record(z.string(), z.unknown()).parse(JSON.parse(line));
  }

  it("adds the active span's trace and span IDs to each line", () => {
    trace.getTracer("test").startActiveSpan("work", (span) => {
      const line = logLine((log) => {
        log.info("inside");
      });
      expect(line["trace_id"]).toBe(span.spanContext().traceId);
      expect(line["span_id"]).toBe(span.spanContext().spanId);
      span.end();
    });
  });

  it("logs a failed statement without the row's values", () => {
    const cause = Object.assign(new DatabaseError("violates a check constraint", 0, "error"), {
      code: "23514",
      constraint: "notes_body",
      detail: "Failing row contains (synthetic body).",
    });
    const failure = new DrizzleQueryError("insert into notes", ["synthetic body"], cause);

    expect(
      logLine((log) => {
        log.error({ failure }, "failed");
      })["failure"],
    ).toEqual({
      name: "error",
      code: "23514",
      constraint: "notes_body",
      message: "violates a check constraint",
    });
  });

  it("logs only the name of a failure that didn't come from Postgres", () => {
    const failure = new TypeError("synthetic body");

    expect(
      logLine((log) => {
        log.error({ failure }, "failed");
      })["failure"],
    ).toEqual({
      name: "TypeError",
    });
  });
});
