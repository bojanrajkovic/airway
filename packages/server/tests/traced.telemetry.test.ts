import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { err, errAsync, ok, okAsync, type Result, type ResultAsync } from "neverthrow";
import { describe, beforeEach, expect, it } from "vitest";
import { currentSpan, Traced } from "../src/telemetry.ts";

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

type Missing = { kind: "not_found" };

class PoolExhausted extends Error {}

class Nights {
  private readonly count = 3;

  @Traced()
  plain(): number {
    currentSpan().setAttribute("airway.test.count", this.count);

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
  result(found: boolean): Result<number, Missing> {
    return found ? ok(this.count) : err({ kind: "not_found" });
  }

  @Traced()
  resultAsync(found: boolean): ResultAsync<number, Missing> {
    return found ? okAsync(this.count) : errAsync({ kind: "not_found" });
  }

  @Traced("nights.load")
  load(): number {
    return this.count;
  }

  @Traced()
  fail(): number {
    throw new PoolExhausted("no connection within 5 s");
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

  it("passes a Result through", () => {
    expect(new Nights().result(true)._unsafeUnwrap()).toBe(3);

    expect(onlySpan().status.code).toBe(SpanStatusCode.UNSET);
  });

  it("ends the span when a ResultAsync settles", async () => {
    expect((await new Nights().resultAsync(true))._unsafeUnwrap()).toBe(3);

    expect(onlySpan().name).toBe("Nights.resultAsync");
  });

  it("names the span after the instance's class and the method", () => {
    new LateNights().plain();

    expect(onlySpan().name).toBe("LateNights.plain");
  });

  it("uses the name passed to @Traced", () => {
    new Nights().load();

    expect(onlySpan().name).toBe("nights.load");
  });

  it("records an Err's kind as error.type, for a Result and a ResultAsync", async () => {
    new Nights().result(false);
    await new Nights().resultAsync(false);

    for (const span of spans.getFinishedSpans()) {
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.attributes["error.type"]).toBe("not_found");
    }

    expect(spans.getFinishedSpans()).toHaveLength(2);
  });

  it("records a thrown error's class and message, and rethrows the error", () => {
    expect(() => new Nights().fail()).toThrow(PoolExhausted);

    const span = onlySpan();
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
    expect(span.attributes["error.type"]).toBe("PoolExhausted");
    expect(span.events[0]?.attributes?.["exception.message"]).toBe("no connection within 5 s");
  });
});
