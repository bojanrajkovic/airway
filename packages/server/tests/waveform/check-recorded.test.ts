import { describe, expect, it } from "vitest";
import { checkRecorded, type TimeRange } from "../../src/waveform/waveform-service.ts";

const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-13T${time}:00Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });
// Two recordings with the mask off from 05:00 to 05:30.
const SEGMENTS = [range("03:00", "05:00"), range("05:30", "11:00")];
const unrecorded = { kind: "unrecorded", recorded: range("03:00", "11:00") };

describe("checkRecorded", () => {
  it.each([
    ["inside a recording", range("04:00", "04:05")],
    ["across the gap between two recordings", range("04:55", "05:35")],
    ["that starts before the first recording and ends inside it", range("02:00", "03:01")],
  ])("accepts a stretch %s", (_where, stretch) => {
    expect(checkRecorded(stretch, SEGMENTS).isOk()).toBe(true);
  });

  it.each([
    ["in the gap between two recordings", range("05:05", "05:25")],
    ["that ends when the first recording starts", range("02:00", "03:00")],
    ["after the last recording", range("11:00", "11:30")],
  ])("returns the recorded times for a stretch %s", (_where, stretch) => {
    expect(checkRecorded(stretch, SEGMENTS)._unsafeUnwrapErr()).toEqual(unrecorded);
  });

  it("returns null recorded times for a night without recordings", () => {
    expect(checkRecorded(range("04:00", "04:05"), [])._unsafeUnwrapErr()).toEqual({
      kind: "unrecorded",
      recorded: null,
    });
  });
});
