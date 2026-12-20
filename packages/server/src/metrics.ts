// Wraps OpenTelemetry instruments. docs/observability.md (Metrics) lists the server's metrics.
import {
  metrics,
  type Attributes,
  type Counter,
  type Gauge,
  type Histogram,
} from "@opentelemetry/api";

/** Names a metric and the meter that creates its instrument. */
export type MetricOptions = { meter: string; name: string; description: string; unit: string };

// Each metric creates its instrument when it first records, because an instrument created before
// the SDK starts never records. The SDK gives two instruments with the same meter, name, type, and
// unit one storage, so two instances of a class record to the same series.

/**
 * Counts things. `A` lists the attributes that each value takes, keyed by the constants in
 * `attributes.ts`.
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

/** Records the latest value of something. `A` lists the attributes that each value takes. */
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

/** Records a distribution, such as durations. `A` lists the attributes that each value takes. */
export class HistogramMetric<A extends Attributes = Record<string, never>> {
  private instrument: Histogram | undefined = undefined;

  constructor(private readonly options: MetricOptions) {}

  record(value: number, attributes: A): void {
    const { meter, name, description, unit } = this.options;
    this.instrument ??= metrics.getMeter(meter).createHistogram(name, { description, unit });
    this.instrument.record(value, attributes);
  }

  /**
   * Runs `fn`, records its duration in seconds with the attributes that `attributes` returns for
   * its value, and returns that value. When `fn` throws, `time` rethrows and records nothing.
   */
  async time<T>(fn: () => PromiseLike<T>, attributes: (settled: T) => A): Promise<T> {
    const started = performance.now();
    const settled = await fn();

    this.record((performance.now() - started) / 1000, attributes(settled));

    return settled;
  }
}
