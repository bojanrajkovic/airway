import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { beforeEach, describe, expect, it } from "vitest";
import { syntheticNights } from "@airway/synthetic/model";
import { cpapData } from "@airway/synthetic/cpap-data";
import { planSegments } from "../../../src/ingest/night/segments.ts";
import {
  folderContext,
  sampleReader,
  segmentFiles,
  usedDays,
  writeFolder,
} from "../../support/cpap-folder.ts";

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

describe("SampleReader.read", () => {
  it("records the night, file count, and row count on a SampleReader.read span", async () => {
    const { nights, zone } = syntheticNights({ seed: 7, nights: 1 })._unsafeUnwrap();
    const files = cpapData(nights, zone)._unsafeUnwrap();
    const [day] = usedDays(files);

    if (day === undefined) {
      throw new Error("expected a used day");
    }

    const plan = planSegments({ night: day.day, zone, day, files: segmentFiles(files, day.day) });
    const ctx = folderContext(await writeFolder(files));
    const { blocks } = (
      await sampleReader(ctx).read({ night: day.day, zone, segments: plan.segments })
    )._unsafeUnwrap();

    const span = spans.getFinishedSpans().find(({ name }) => name === "SampleReader.read");
    expect(span?.attributes).toEqual({
      "airway.night": day.day.toString(),
      "airway.ingest.files": plan.segments.flatMap(({ plds }) => plds).length,
      "airway.ingest.rows": blocks.reduce((sum, { ts }) => sum + ts.length, 0),
    });
    expect(spans.getFinishedSpans().filter(({ name }) => name === "EdfFiles.read")).toHaveLength(
      blocks.length,
    );
  });
});
