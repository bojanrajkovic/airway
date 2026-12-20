import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { describe, expect, expectTypeOf, it } from "vitest";
import { ATTR_ERROR_TYPE, ATTR_OUTCOME } from "../src/attributes.ts";
import { CounterMetric, GaugeMetric, HistogramMetric } from "../src/metrics.ts";

const METER = "airway/test";

// Built at module load, before `inMemoryTelemetry` starts the SDK in `beforeAll`.
const early = new CounterMetric<{ [ATTR_OUTCOME]: "ok" | "error" }>({
  meter: METER,
  name: "airway.test.early",
  description: "A counter built before the SDK starts.",
  unit: "{call}",
});

const { metricReader } = inMemoryTelemetry();

type Point = { attributes: unknown; value: unknown };

/** Returns each data point of the metric `name` since the last collect. */
async function points(name: string): Promise<Point[]> {
  const { resourceMetrics } = await metricReader.collect();

  return resourceMetrics.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === name)
    .flatMap((metric) => metric.dataPoints.map(({ attributes, value }) => ({ attributes, value })));
}

describe("CounterMetric", () => {
  it("records once the SDK has started, when it was built before", async () => {
    early.increment({ [ATTR_OUTCOME]: "ok" });
    early.add(2, { [ATTR_OUTCOME]: "error" });
    expectTypeOf<{ outcom: "ok" }>().not.toExtend<Parameters<typeof early.increment>[0]>();

    expect(await points("airway.test.early")).toEqual([
      { attributes: { outcome: "ok" }, value: 1 },
      { attributes: { outcome: "error" }, value: 2 },
    ]);
  });

  it("records two metrics with the same name to one series", async () => {
    const options = {
      meter: METER,
      name: "airway.test.shared",
      description: "A counter that two instances record.",
      unit: "{call}",
    };

    new CounterMetric(options).increment({});
    new CounterMetric(options).increment({});

    expect(await points("airway.test.shared")).toEqual([{ attributes: {}, value: 2 }]);
  });
});

describe("GaugeMetric", () => {
  it("records an instant as Unix seconds", async () => {
    const gauge = new GaugeMetric({
      meter: METER,
      name: "airway.test.instant",
      description: "A gauge of an instant.",
      unit: "s",
    });

    gauge.setInstant(Temporal.Instant.from("2030-01-02T03:04:05.5Z"), {});

    expect(await points("airway.test.instant")).toEqual([
      { attributes: {}, value: 1_893_553_445.5 },
    ]);
  });
});

describe("HistogramMetric.time", () => {
  const histogram = new HistogramMetric<{ [ATTR_ERROR_TYPE]?: string }>({
    meter: METER,
    name: "airway.test.duration",
    description: "A histogram that `time` records.",
    unit: "s",
  });

  it("returns what fn returned, and records its duration with attributes from that value", async () => {
    await points("airway.test.duration");

    const settled = await histogram.time(
      async () => await Promise.resolve({ ok: false, code: "NOT_FOUND" }),
      ({ code }) => ({ [ATTR_ERROR_TYPE]: code }),
    );

    expect(settled).toEqual({ ok: false, code: "NOT_FOUND" });
    const recorded = await points("airway.test.duration");
    expect(recorded.map(({ attributes }) => attributes)).toEqual([{ "error.type": "NOT_FOUND" }]);
    expect(recorded[0]?.value).toMatchObject({ count: 1 });
  });

  it("rethrows when fn throws, and records nothing", async () => {
    await points("airway.test.duration");

    await expect(
      histogram.time(
        async () => await Promise.reject(new Error("boom")),
        () => ({}),
      ),
    ).rejects.toThrow("boom");

    expect(await points("airway.test.duration")).toEqual([]);
  });
});
