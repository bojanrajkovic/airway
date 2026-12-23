import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { describe, beforeEach, expect, it } from "vitest";
import { getCurrentSpan, Traced } from "../src/telemetry.ts";

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

/** Returns the ended span. Throws unless exactly one span has ended. */
function onlySpan(): ReadableSpan {
  const [span, ...rest] = spans.getFinishedSpans();
  if (span === undefined || rest.length > 0) {
    throw new Error(`expected one ended span, got ${String(spans.getFinishedSpans().length)}`);
  }

  return span;
}

class PoolExhausted extends Error {}

type TimedOut = { kind: "timeout" };

class Nights {
  private readonly count = 3;

  @Traced()
  plain(): number {
    getCurrentSpan().setAttribute("airway.test.count", this.count);

    return this.count;
  }

  @Traced()
  async promise(): Promise<number> {
    return await Promise.resolve(this.count);
  }

  // A drizzle query is a thenable that isn't a `Promise`.
  @Traced()
  thenable(): PromiseLike<number> {
    const settled = new Promise<number>((resolve) => {
      setTimeout(resolve, 5, this.count);
    });

    return { then: async (onResolve, onReject) => await settled.then(onResolve, onReject) };
  }

  @Traced()
  outcome(): TimedOut {
    return { kind: "timeout" };
  }

  @Traced("nights.load")
  load(): number {
    return this.count;
  }

  @Traced()
  fail(): number {
    throw new PoolExhausted("no connection within 5 s");
  }

  @Traced()
  async reject(): Promise<number> {
    return await Promise.reject(new PoolExhausted("no connection within 5 s"));
  }
}

class LateNights extends Nights {}

describe("Traced", () => {
  it("passes a plain value through and lets the method set attributes on its span", () => {
    expect(new Nights().plain()).toBe(3);

    expect(onlySpan().status.code).toBe(SpanStatusCode.UNSET);
    expect(onlySpan().attributes["airway.test.count"]).toBe(3);
  });

  it("ends the span when a Promise resolves", async () => {
    expect(await new Nights().promise()).toBe(3);

    expect(onlySpan().name).toBe("Nights.promise");
  });

  it("ends the span when a thenable that isn't a Promise resolves", async () => {
    const pending = new Nights().thenable();

    expect(spans.getFinishedSpans()).toHaveLength(0);
    expect(await pending).toBe(3);
    expect(onlySpan().name).toBe("Nights.thenable");
  });

  it("names the span after the instance's class and the method", () => {
    new LateNights().plain();

    expect(onlySpan().name).toBe("LateNights.plain");
  });

  it("uses the name passed to @Traced", () => {
    new Nights().load();

    expect(onlySpan().name).toBe("nights.load");
  });

  it("marks the span failed when the method returns a timeout", () => {
    expect(new Nights().outcome()).toEqual({ kind: "timeout" });

    expect(onlySpan().status.code).toBe(SpanStatusCode.ERROR);
    expect(onlySpan().attributes["error.type"]).toBe("timeout");
  });

  it("records a thrown error's class and message, and rethrows the error", () => {
    expect(() => new Nights().fail()).toThrow(PoolExhausted);

    const span = onlySpan();
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
    expect(span.attributes["error.type"]).toBe("PoolExhausted");
    expect(span.events[0]?.attributes?.["exception.message"]).toBe("no connection within 5 s");
  });

  it("records a rejected Promise's error, and rejects with the error", async () => {
    await expect(new Nights().reject()).rejects.toBeInstanceOf(PoolExhausted);

    expect(onlySpan().status.code).toBe(SpanStatusCode.ERROR);
    expect(onlySpan().attributes["error.type"]).toBe("PoolExhausted");
  });
});
