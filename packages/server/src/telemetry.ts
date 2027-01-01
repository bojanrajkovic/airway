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
import { ATTR_ERROR_TYPE } from "./attributes.ts";
import { unwrapDriverError } from "./db/failure.ts";
import { getErrorKind, isTagged } from "./db/query.ts";
import type { RunRefused } from "./db/run.ts";
import type { FileChanged } from "./waveform/waveform-service.ts";

// The trace API returns a proxy, so a tracer created at module load works once the SDK starts.
const tracer = trace.getTracer("airway");

// The named outcomes that report an error. For any other outcome, `finish` leaves the span's status
// unset. Most other outcomes are expected results, such as `not_found` or `cancelled`. Code that
// returns another kind of failure, such as the notes migration, sets the status itself.
const FAILED_KINDS: ReadonlySet<string> = new Set<(RunRefused | FileChanged)["kind"]>([
  "sql_error",
  "timeout",
  "file_changed",
]);

/**
 * Runs `fn` in an active span named `name`, ends the span when `fn` returns, and returns `fn`'s
 * result. `fn` sets its own attributes on `span`.
 *
 * When `fn` returns a named outcome whose `kind` is in `FAILED_KINDS`, `inSpan` marks the span failed
 * and sets `error.type` to the `kind`.
 *
 * When `fn` throws, `inSpan` marks the span failed, records the exception, sets `error.type` to the
 * name that `getErrorKind` returns for the exception, and rethrows.
 */
export function inSpan<T>(name: string, fn: (span: Span) => T): T {
  return tracer.startActiveSpan(name, (span) => {
    try {
      const value = fn(span);
      finish(span, value);

      return value;
    } catch (error) {
      fail(span, error);
    }
  });
}

/**
 * Runs `fn` in a span, as `inSpan` does. The span ends when `fn`'s `Promise` settles. If `fn`
 * throws before it returns, `inSpanAsync` returns a `Promise` that rejects with the error.
 */
export async function inSpanAsync<T>(name: string, fn: (span: Span) => Promise<T>): Promise<T> {
  return await tracer.startActiveSpan(
    name,
    async (span) => await settle(span, async () => await fn(span)),
  );
}

/**
 * Returns a method decorator that runs the method in an active span, as `inSpan` does. The method
 * can return a plain value, a `Promise`, or another thenable. The span ends when the method returns
 * a plain value, or when the `Promise` or thenable settles. If the method returns a thenable that
 * isn't a `Promise`, the caller receives a `Promise`. Inside the method, `getCurrentSpan()` returns
 * this span.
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
          if (isThenable(result)) {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- R is this thenable's type
            return settle(span, () => result) as R;
          }

          finish(span, result);

          return result;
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
export function getCurrentSpan(): Span {
  return trace.getActiveSpan() ?? NON_RECORDING;
}

/** Marks `span` failed if `value` is a named outcome whose `kind` is in `FAILED_KINDS`, then ends it. */
function finish(span: Span, value: unknown): void {
  if (isTagged(value) && FAILED_KINDS.has(value.kind)) {
    span.setStatus({ code: SpanStatusCode.ERROR });
    span.setAttribute(ATTR_ERROR_TYPE, value.kind);
  }

  span.end();
}

/**
 * Awaits the `Promise` or thenable that `run` returns, then calls `finish` to end `span`. If the
 * `Promise` or thenable rejects, or `run` throws, `settle` calls `fail`, which records the error, ends
 * the span, and rethrows the error.
 */
async function settle<T>(span: Span, run: () => PromiseLike<T>): Promise<T> {
  try {
    const value = await run();
    finish(span, value);

    return value;
  } catch (error) {
    fail(span, error);
  }
}

/**
 * Records the error on `span` (class, message, and stack), marks the span failed, ends it, and
 * rethrows the error. For an error that Drizzle wrapped, records the original error, because
 * Drizzle's message includes the row's values.
 */
function fail(span: Span, error: unknown): never {
  const recorded = unwrapDriverError(error);
  span.recordException(recorded instanceof Error ? recorded : String(recorded));
  span.setStatus({ code: SpanStatusCode.ERROR });
  span.setAttribute(ATTR_ERROR_TYPE, getErrorKind(error));
  span.end();

  throw error;
}

// A deployment can change the global propagator with OTEL_PROPAGATORS, so `getCurrentTraceparent` and
// `contextOf` use this propagator directly.
const propagator = new W3CTraceContextPropagator();

/** Returns the active trace context as a W3C `traceparent`, or null outside a trace. */
export function getCurrentTraceparent(): string | null {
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
