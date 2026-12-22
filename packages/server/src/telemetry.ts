// Runs service code in spans. docs/observability.md covers what goes on a span and what gets
// logged.
import {
  context,
  defaultTextMapGetter,
  defaultTextMapSetter,
  INVALID_SPAN_CONTEXT,
  ProxyTracerProvider,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
  type Context,
  type Span,
} from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { Err, ResultAsync, type Result } from "neverthrow";
import { ATTR_ERROR_TYPE } from "./attributes.ts";
import { driverError } from "./db/failure.ts";
import { errorKind } from "./db/query.ts";

// The trace API returns a proxy, so a tracer created at module load works once the SDK starts.
const tracer = trace.getTracer("airway");

/** A service's error is one case of the service's error union, and `kind` names the case. */
export type Tagged = { kind: string };

/**
 * Runs `fn` in an active span named `name`, ends the span when `fn` returns, and returns `fn`'s
 * result. `fn` sets its own attributes on `span`.
 *
 * - When `fn` returns an `Err`, `inSpan` marks the span failed and sets `error.type` to the error's
 *   `kind`.
 * - When `fn` throws, `inSpan` marks the span failed, records the exception, sets `error.type` to
 *   the name that `errorKind` returns for the exception, and rethrows.
 */
export function inSpan<T, E extends Tagged>(
  name: string,
  fn: (span: Span) => Result<T, E>,
): Result<T, E>;
export function inSpan<T>(name: string, fn: (span: Span) => T): T;
export function inSpan<T>(name: string, fn: (span: Span) => T): T {
  return tracer.startActiveSpan(name, (span) => {
    try {
      return finish(span, fn(span));
    } catch (error) {
      fail(span, error);
    }
  });
}

/**
 * Runs `fn` in a span, as `inSpan` does. `fn` returns a `ResultAsync` or a `Promise`, and the span
 * ends when that value settles. If `fn` throws before it returns, `inSpanAsync` returns a
 * `ResultAsync` that rejects with the error.
 */
export function inSpanAsync<T, E extends Tagged>(
  name: string,
  fn: (span: Span) => ResultAsync<T, E>,
): ResultAsync<T, E>;
export function inSpanAsync<T>(name: string, fn: (span: Span) => Promise<T>): Promise<T>;
export function inSpanAsync(
  name: string,
  fn: (span: Span) => ResultAsync<unknown, Tagged> | Promise<unknown>,
): ResultAsync<unknown, Tagged> | Promise<unknown> {
  return tracer.startActiveSpan(name, (span): ResultAsync<unknown, Tagged> | Promise<unknown> => {
    let result: ResultAsync<unknown, Tagged> | Promise<unknown>;
    try {
      result = fn(span);
    } catch (error) {
      return new ResultAsync(
        settle(span, () => {
          throw error;
        }),
      );
    }

    return result instanceof ResultAsync
      ? new ResultAsync(settle(span, () => result))
      : settle(span, async () => await result);
  });
}

/**
 * Returns a method decorator that runs the method in an active span, as `inSpan` does. The method
 * can return a plain value, a `Promise` or another thenable, a `Result`, or a `ResultAsync`, and
 * the span ends when the value settles. A caller gets a `Promise` in place of another thenable.
 * Inside the method, `currentSpan()` returns this span.
 *
 * `@Traced()` names the span `Class.method`, and reads the class name from the instance.
 * `@Traced("name")` sets the span's name to `name`.
 */
export function Traced(name?: string) {
  return <This extends object, Args extends unknown[], R>(
    method: (this: This, ...args: Args) => R,
    // A static method's `this` is the class, whose constructor is `Function`.
    context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => R> & {
      static: false;
    },
  ) =>
    function (this: This, ...args: Args): R {
      const spanName = name ?? `${this.constructor.name}.${String(context.name)}`;

      return tracer.startActiveSpan(spanName, (span): R => {
        try {
          const result = method.apply(this, args);
          if (result instanceof ResultAsync) {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- R is this ResultAsync's type
            return new ResultAsync(settle(span, () => result)) as R;
          }

          if (isThenable(result)) {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- R is this thenable's type
            return settle(span, () => result) as R;
          }

          return finish(span, result);
        } catch (error) {
          fail(span, error);
        }
      });
    };
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  "then" in value &&
  typeof value.then === "function";

const NON_RECORDING = trace.wrapSpanContext(INVALID_SPAN_CONTEXT);

/** Returns the active span, or a non-recording span when no span is active. */
export function currentSpan(): Span {
  return trace.getActiveSpan() ?? NON_RECORDING;
}

/**
 * Awaits the value that `run` returns. Ends `span` with `finish` when the value resolves, and with
 * `fail` when it rejects or `run` throws.
 */
async function settle<T>(span: Span, run: () => PromiseLike<T>): Promise<T> {
  try {
    return finish(span, await run());
  } catch (error) {
    fail(span, error);
  }
}

// The overloads guarantee that any `Err` checked here wraps a `Tagged` error.
const isFailure = (value: unknown): value is Err<unknown, Tagged> => value instanceof Err;

function finish<T>(span: Span, value: T): T {
  if (isFailure(value)) {
    span.setStatus({ code: SpanStatusCode.ERROR });
    span.setAttribute(ATTR_ERROR_TYPE, value.error.kind);
  }

  span.end();

  return value;
}

/**
 * Records the error on `span` (class, message, and stack), marks the span failed, ends it, and
 * rethrows the error. For an error that Drizzle wrapped, records the original error, because
 * Drizzle's message includes the row's values.
 */
function fail(span: Span, error: unknown): never {
  const recorded = driverError(error);
  span.recordException(recorded instanceof Error ? recorded : String(recorded));
  span.setStatus({ code: SpanStatusCode.ERROR });
  span.setAttribute(ATTR_ERROR_TYPE, errorKind(error));
  span.end();

  throw error;
}

// OTEL_PROPAGATORS=none makes the global propagator a no-op, so `currentTraceparent` and
// `contextOf` use this propagator directly.
const propagator = new W3CTraceContextPropagator();

/** Returns the active trace context as a W3C `traceparent`, or null outside a trace. */
export function currentTraceparent(): string | null {
  const carrier: { traceparent?: string } = {};
  propagator.inject(context.active(), carrier, defaultTextMapSetter);

  return carrier.traceparent ?? null;
}

/**
 * Returns the trace context parsed from `traceparent`, or the active context when `traceparent` is
 * null.
 */
export function contextOf(traceparent: string | null): Context {
  return traceparent === null
    ? context.active()
    : propagator.extract(ROOT_CONTEXT, { traceparent }, defaultTextMapGetter);
}

/**
 * Exports the spans that this thread has ended but not yet sent. A worker thread calls it after
 * each task. piscina terminates workers, and a terminated worker never emits `beforeExit`, the
 * event that flushes the main thread's SDK.
 */
export async function flushSpans(): Promise<void> {
  const provider = trace.getTracerProvider();
  // oxlint-disable-next-line typescript/no-deprecated -- the API has no other way to reach the SDK's provider
  const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;

  if (isFlushable(delegate)) {
    await delegate.forceFlush();
  }
}

/**
 * Resolves to a tracer provider with `forceFlush`. The SDK's providers have it, and the API's no-op
 * provider doesn't.
 */
type Flushable = { forceFlush: () => Promise<void> };

const isFlushable = (value: object): value is Flushable =>
  "forceFlush" in value && typeof value.forceFlush === "function";
