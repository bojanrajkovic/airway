import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { beforeEach, describe, expect, it } from "vitest";
import {
  breathReader,
  folderContext,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

describe("BreathReader.read", () => {
  it("records the night, file count, and breath count on a BreathReader.read span", async () => {
    const { planned, files } = synthesizedNights([], 1);
    const [plan] = planned;

    if (plan === undefined) {
      throw new Error("expected a planned night");
    }

    const { blocks } = (
      await breathReader(folderContext(await writeFolder(files))).read(plan)
    )._unsafeUnwrap();

    const span = spans.getFinishedSpans().find(({ name }) => name === "BreathReader.read");
    expect(span?.attributes).toEqual({
      "airway.night": plan.night.toString(),
      "airway.ingest.files": plan.segments.length,
      "airway.ingest.rows": blocks.reduce((sum, { ts }) => sum + ts.length, 0),
    });
    expect(spans.getFinishedSpans().filter(({ name }) => name === "EdfFiles.read")).toHaveLength(
      plan.segments.length,
    );
  });
});
