// Wraps OpenTelemetry instruments. docs/observability.md (Metrics) lists the server's metrics.
import {
  metrics,
  type Attributes,
  type Counter,
  type Gauge,
  type Histogram,
} from "@opentelemetry/api";
import type { ResultAsync } from "neverthrow";

/**
 * The name, description, and unit of a metric's instrument, and the name of the meter that creates
 * the instrument.
 */
export type MetricOptions = { meter: string; name: string; description: string; unit: string };

// Each metric creates its instrument when it first records a value, so code can build a metric
// before the SDK starts.

/**
 * Adds values to a running total, such as a count of rows. `A` lists the attributes that callers
 * pass with each value, keyed by the constants in `attributes.ts`.
 */
export class CounterMetric<A extends Attributes = Record<string, never>> {
  private instrument: Counter | undefined = undefined;

  constructor(private readonly options: MetricOptions) {}

  add(value: number, attributes: A): void {
    const { meter, name, description, unit } = this.options;
    this.instrument ??= metrics.getMeter(meter).createCounter(name, { description, unit });
    this.instrument.add(value, attributes);
  }

  increment(attributes: A): void {
    this.add(1, attributes);
  }
}

/**
 * Records the latest value of a measurement, such as the time of the last poll. `A` lists the
 * attributes that callers pass with each value.
 */
export class GaugeMetric<A extends Attributes = Record<string, never>> {
  private instrument: Gauge | undefined = undefined;

  constructor(private readonly options: MetricOptions) {}

  set(value: number, attributes: A): void {
    const { meter, name, description, unit } = this.options;
    this.instrument ??= metrics.getMeter(meter).createGauge(name, { description, unit });
    this.instrument.record(value, attributes);
  }

  /** Records `instant` as Unix seconds. */
  setInstant(instant: Temporal.Instant, attributes: A): void {
    this.set(instant.epochMilliseconds / 1000, attributes);
  }
}

/**
 * Records the distribution of a measurement, such as a duration. `A` lists the attributes that
 * callers pass with each value.
 */
export class HistogramMetric<A extends Attributes = Record<string, never>> {
  private instrument: Histogram | undefined = undefined;

  constructor(private readonly options: MetricOptions) {}

  record(value: number, attributes: A): void {
    const { meter, name, description, unit } = this.options;
    this.instrument ??= metrics.getMeter(meter).createHistogram(name, { description, unit });
    this.instrument.record(value, attributes);
  }

  /**
   * Awaits `fn`, records how long `fn` took in seconds, and returns the value that `fn` resolved
   * to. `attributes` maps that value to the attributes that `time` records with the duration.
   *
   * When `fn` throws, `time` rethrows the error. It records a duration for the failed call only when
   * the caller passes `failed`, which maps the error to the attributes.
   */
  async time<T>(
    fn: () => PromiseLike<T>,
    attributes: (settled: T) => A,
    failed?: (error: unknown) => A,
  ): Promise<T> {
    const started = performance.now();
    const seconds = (): number => (performance.now() - started) / 1000;

    let settled: T;
    try {
      settled = await fn();
    } catch (error) {
      if (failed !== undefined) {
        this.record(seconds(), failed(error));
      }

      throw error;
    }

    this.record(seconds(), attributes(settled));

    return settled;
  }
}

/** Names how a timed step ended. */
export type Outcome = "ok" | "error";

/**
 * Runs `step` and passes its outcome and duration in seconds to `record`. Returns `step`'s result.
 */
export function timed<T, E>(
  record: (outcome: Outcome, seconds: number) => void,
  step: () => ResultAsync<T, E>,
): ResultAsync<T, E> {
  const start = performance.now();
  const seconds = (): number => (performance.now() - start) / 1000;

  return step()
    .andTee(() => {
      record("ok", seconds());
    })
    .orTee(() => {
      record("error", seconds());
    });
}
