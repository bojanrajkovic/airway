import { describe, expect, it } from "vitest";
import { currentSpan } from "../src/telemetry.ts";

describe("currentSpan", () => {
  it("returns a non-recording span when no SDK is running", () => {
    expect(currentSpan().isRecording()).toBe(false);
  });
});
