import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { context, SpanStatusCode, trace, type Attributes } from "@opentelemetry/api";
import { DataPointType } from "@opentelemetry/sdk-metrics";
import { beforeEach, describe, expect, it } from "vitest";
import { computeNight } from "../../../src/ingest/workers/ingest-worker.ts";
import { getCurrentTraceparent } from "../../../src/telemetry.ts";
import {
  folderCore,
  nightTasks,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";
import { bundledWorker, testWorkers } from "../../support/ingest-workers.ts";

const { spans, metricReader } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

const synthetic = synthesizedNights([], 1);
const [task] = nightTasks(synthetic);

if (task === undefined) {
  throw new Error("expected a synthetic night");
}

type HistogramPoint = { attributes: Attributes; count: number; sum: number | undefined };

// Returns the points that each histogram recorded since the last collection, keyed by the
// histogram's name.
async function histograms(): Promise<Map<string, HistogramPoint[]>> {
  const { resourceMetrics } = await metricReader.collect();

  return new Map(
    resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .filter((metric) => metric.dataPointType === DataPointType.HISTOGRAM)
      .map(({ descriptor, dataPoints }) => [
        descriptor.name,
        dataPoints.map(({ attributes, value: { count, sum } }) => ({ attributes, count, sum })),
      ]),
  );
}

describe("the ingest worker", () => {
  it("opens the computeNight span as a child of the caller's span", async () => {
    const core = folderCore(await writeFolder(synthetic.files));
    const parent = trace.getTracer("test").startSpan("IngestWorkers.compute");
    const traceparent = context.with(
      trace.setSpan(context.active(), parent),
      getCurrentTraceparent,
    );
    parent.end();

    await computeNight(task, traceparent, core.config);

    const compute = spans.getFinishedSpans().find(({ name }) => name === "computeNight");
    expect(compute?.parentSpanContext?.spanId).toBe(parent.spanContext().spanId);
    expect(compute?.spanContext().traceId).toBe(parent.spanContext().traceId);
    expect(compute?.attributes["airway.night"]).toBe(task.night.toString());
    expect(
      spans
        .getFinishedSpans()
        .filter(
          ({ parentSpanContext }) => parentSpanContext?.spanId === compute?.spanContext().spanId,
        )
        .map(({ name }) => name),
    ).toEqual(["Segmenter.build", "EventScorer.score", "SampleReader.read", "BreathReader.read"]);
  });
});

describe("IngestWorkers.compute", () => {
  it("records how long the night took and how long it waited for a worker", async () => {
    const core = folderCore(await writeFolder(synthetic.files));
    const nights = testWorkers(await bundledWorker(), core);

    const outcome = await nights.compute(task);

    if (outcome.kind === "failed") {
      throw new Error("expected a computed night", { cause: outcome.error });
    }

    const { steps } = outcome.night;

    const recorded = await histograms();
    const [night, ...otherNights] = recorded.get("airway.ingest.night.duration") ?? [];
    const [queue, ...otherQueues] = recorded.get("airway.ingest.queue.duration") ?? [];
    const computing = Object.values(steps).reduce((sum, step) => sum + step, 0);
    expect([otherNights, otherQueues]).toEqual([[], []]);
    expect(night).toMatchObject({ attributes: { outcome: "ok" }, count: 1 });
    expect(queue).toMatchObject({ count: 1 });
    // `compute` subtracts the worker's step times from the night's duration to get the wait.
    expect(queue?.sum).toBeCloseTo((night?.sum ?? Number.NaN) - computing, 9);
  }, 60_000);

  it("sets the span's error.type to the reason and records the duration with the outcome error when an EVE file can't be read", async () => {
    const files = synthetic.files.filter(({ path }) => !path.endsWith("_EVE.edf"));
    const nights = testWorkers(await bundledWorker(), folderCore(await writeFolder(files)));
    await histograms();

    const outcome = await nights.compute(task);

    expect(outcome).toMatchObject({
      kind: "failed",
      reason: "read_failed",
      path: task.eveFiles[0]?.path,
    });
    const span = spans.getFinishedSpans().find(({ name }) => name === "IngestWorkers.compute");
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.attributes["error.type"]).toBe("read_failed");
    expect((await histograms()).get("airway.ingest.night.duration")).toMatchObject([
      { attributes: { outcome: "error" }, count: 1 },
    ]);
  }, 60_000);
});
