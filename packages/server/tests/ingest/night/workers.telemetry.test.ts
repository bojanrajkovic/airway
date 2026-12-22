import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { context, trace } from "@opentelemetry/api";
import { beforeEach, describe, expect, it } from "vitest";
import { transformer } from "@airway/contract/transformer";
import { encodeTask } from "../../../src/ingest/night/night.ts";
import { computeNight } from "../../../src/ingest/night/night-worker.ts";
import { currentTraceparent } from "../../../src/telemetry.ts";
import {
  folderCore,
  nightTasks,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

const synthetic = synthesizedNights([], 1);
const [task] = nightTasks(synthetic);

if (task === undefined) {
  throw new Error("expected a synthetic night");
}

describe("the night worker", () => {
  it("opens the computeNight span as a child of the caller's span", async () => {
    const core = folderCore(await writeFolder(synthetic.files));
    const parent = trace.getTracer("test").startSpan("NightWorkers.compute");
    const traceparent = context.with(trace.setSpan(context.active(), parent), currentTraceparent);
    parent.end();

    await computeNight(
      { kind: "night", task: encodeTask(task), traceparent },
      { config: transformer.serialize(core.config) },
    );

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
