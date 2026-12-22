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

  const rejected = Object.assign(new DatabaseError("violates a check constraint", 0, "error"), {
    severity: "ERROR",
    code: "23514",
    constraint: "notes_body",
    detail: "Failing row contains (synthetic body).",
  });

  it.each([
    ["Postgres", rejected],
    ["Drizzle", new DrizzleQueryError("insert into notes", ["synthetic body"], rejected)],
  ])("leaves the row's values out of a %s error logged under err", (_source, error) => {
    const line = logLine((log) => {
      log.error({ err: error }, "statement failed");
    });

    expect(line["err"]).toEqual({
      name: "error",
      code: "23514",
      constraint: "notes_body",
      message: "violates a check constraint",
    });
  });

  it("writes the stack and the cause of any other error logged under err", () => {
    const line = logLine((log) => {
      log.error({ err: new TypeError("bug", { cause: new Error("reason") }) }, "work failed");
    });

    expect(line["err"]).toMatchObject({
      type: "TypeError",
      message: "bug",
      cause: { type: "Error", message: "reason" },
    });
    expect(line).toHaveProperty("err.stack");
  });
});
