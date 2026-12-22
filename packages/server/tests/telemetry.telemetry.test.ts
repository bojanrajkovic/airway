import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { err, errAsync, ok, okAsync } from "neverthrow";
import { beforeEach, describe, expect, it } from "vitest";
import { ConnectionFailed } from "../src/db/query.ts";
import { inSpan, inSpanAsync } from "../src/telemetry.ts";

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

/** Returns the only ended span. Throws if there isn't exactly one. */
function onlySpan(): ReadableSpan {
  const [span, ...rest] = spans.getFinishedSpans();
  if (span === undefined || rest.length > 0) {
    throw new Error(`expected one ended span, got ${String(spans.getFinishedSpans().length)}`);
  }

  return span;
}

/**
 * Returns the inner span's parent span ID and the outer span's own span ID. The inner span ends
 * first.
 */
function innerParentAndOuter(): [string | undefined, string | undefined] {
  const finished = spans.getFinishedSpans();
  expect(finished).toHaveLength(2);
  const [inner, outer] = finished;

  return [inner?.parentSpanContext?.spanId, outer?.spanContext().spanId];
}

class PoolExhausted extends Error {}

describe("inSpan", () => {
  it("passes an Ok through and leaves the span's status unset", () => {
    expect(inSpan("work", () => ok(42))._unsafeUnwrap()).toBe(42);

    const span = onlySpan();
    expect(span.name).toBe("work");
    expect(span.status.code).toBe(SpanStatusCode.UNSET);
    expect(span.attributes["error.type"]).toBeUndefined();
  });

  it("passes a plain value through and leaves the span's status unset", () => {
    expect(inSpan("work", () => 42)).toBe(42);
    expect(onlySpan().status.code).toBe(SpanStatusCode.UNSET);
  });

  it("passes an Err through and records its kind as error.type", () => {
    const result = inSpan("work", () => err({ kind: "not_found" as const }));

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
    expect(onlySpan().status.code).toBe(SpanStatusCode.ERROR);
    expect(onlySpan().attributes["error.type"]).toBe("not_found");
  });

  it("records unavailable as error.type when the database connection fails", () => {
    expect(() =>
      inSpan("work", () => {
        throw new ConnectionFailed("connect_failed", { cause: new Error("refused") });
      }),
    ).toThrow(ConnectionFailed);

    expect(onlySpan().attributes["error.type"]).toBe("unavailable");
  });

  it("records a thrown error's class, message, and stack, and rethrows it", () => {
    expect(() =>
      inSpan("work", () => {
        throw new PoolExhausted("no connection within 5 s");
      }),
    ).toThrow(PoolExhausted);

    const span = onlySpan();
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
    expect(span.attributes["error.type"]).toBe("PoolExhausted");
    expect(span.events[0]?.name).toBe("exception");
    expect(span.events[0]?.attributes?.["exception.message"]).toBe("no connection within 5 s");
    expect(span.events[0]?.attributes?.["exception.stacktrace"]).toContain(
      "telemetry.telemetry.test.ts",
    );
  });

  it("leaves the row's values out of the exception when a Drizzle query fails", () => {
    const failed = new DrizzleQueryError(
      "insert into notes",
      ["synthetic body"],
      new Error("violates a check constraint"),
    );

    expect(() =>
      inSpan("work", () => {
        throw failed;
      }),
    ).toThrow(failed);

    const exception = onlySpan().events[0]?.attributes;
    expect(exception?.["exception.message"]).toBe("violates a check constraint");
    expect(exception?.["exception.stacktrace"]).not.toContain("synthetic body");
  });

  it("makes the span the parent of spans that the work starts", () => {
    inSpan("outer", () => ok(inSpan("inner", () => ok(1))));

    const [parent, outer] = innerParentAndOuter();
    expect(parent).toBe(outer);
  });
});

describe("inSpanAsync", () => {
  it("passes an Ok through and ends the span when the work settles", async () => {
    const result = await inSpanAsync("work", () => okAsync("done"));

    expect(result._unsafeUnwrap()).toBe("done");
    expect(onlySpan().status.code).toBe(SpanStatusCode.UNSET);
  });

  it("records an Err's kind as error.type", async () => {
    const result = await inSpanAsync("work", () => errAsync({ kind: "timeout" as const }));

    expect(result._unsafeUnwrapErr()).toEqual({ kind: "timeout" });
    expect(onlySpan().attributes["error.type"]).toBe("timeout");
  });

  it("records a thrown error's class and rejects with the error", async () => {
    await expect(
      inSpanAsync("work", () => {
        throw new PoolExhausted("secret");
      }),
    ).rejects.toBeInstanceOf(PoolExhausted);

    expect(onlySpan().attributes["error.type"]).toBe("PoolExhausted");
  });

  it("returns a Promise's value and ends the span when the Promise settles", async () => {
    expect(await inSpanAsync("work", async () => await Promise.resolve(42))).toBe(42);
    expect(onlySpan().status.code).toBe(SpanStatusCode.UNSET);
  });

  it("records a rejected Promise's error and rejects with it", async () => {
    const failed = new ConnectionFailed("connect_failed", { cause: new Error("refused") });

    await expect(inSpanAsync("work", async () => await Promise.reject(failed))).rejects.toBe(
      failed,
    );

    expect(onlySpan().status.code).toBe(SpanStatusCode.ERROR);
    expect(onlySpan().attributes["error.type"]).toBe("unavailable");
  });

  it("keeps its span active across awaits inside the work", async () => {
    await inSpanAsync("outer", () =>
      okAsync(undefined).andThen(() => inSpanAsync("inner", () => okAsync(1))),
    );

    const [parent, outer] = innerParentAndOuter();
    expect(parent).toBe(outer);
  });
});
