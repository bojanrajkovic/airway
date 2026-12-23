import { describe, expect, it } from "vitest";
import { getCurrentSpan } from "../src/telemetry.ts";

describe("getCurrentSpan", () => {
  it("returns a non-recording span when no SDK is running", () => {
    expect(getCurrentSpan().isRecording()).toBe(false);
  });
});
