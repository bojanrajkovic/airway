import { describe, expect, it } from "vitest";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { toDragSelection, getSelectionBox } from "../../src/waveform/selection.ts";

// Times are on the morning of 2030-01-08, in UTC.
const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-08T${time}Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });

describe("toDragSelection", () => {
  it("returns the range between the drag's two instants", () => {
    expect(toDragSelection(at("03:13:30"), at("03:14:10"))).toEqual(range("03:13:30", "03:14:10"));
  });

  it("puts the earlier instant first for a drag to the left", () => {
    expect(toDragSelection(at("03:14:10"), at("03:13:30"))).toEqual(range("03:13:30", "03:14:10"));
  });

  it("rounds each instant to the nearest whole second", () => {
    expect(toDragSelection(at("03:13:30.499"), at("03:14:09.500"))).toEqual(
      range("03:13:30", "03:14:10"),
    );
  });

  it("returns null when both instants round to the same second", () => {
    expect(toDragSelection(at("03:13:30"), at("03:13:30"))).toBeNull();
    expect(toDragSelection(at("03:13:29.600"), at("03:13:30.400"))).toBeNull();
  });
});

describe("getSelectionBox", () => {
  const WINDOW = range("03:10:00", "03:20:00");

  it("returns the selection's left edge and width as shares of the window's length", () => {
    expect(getSelectionBox(range("03:12:00", "03:15:00"), WINDOW)).toEqual({
      left: 0.2,
      width: 0.3,
    });
  });

  it("cuts the box off at the window's edges", () => {
    expect(getSelectionBox(range("03:05:00", "03:15:00"), WINDOW)).toEqual({ left: 0, width: 0.5 });
    expect(getSelectionBox(range("03:15:00", "03:25:00"), WINDOW)).toEqual({
      left: 0.5,
      width: 0.5,
    });
    expect(getSelectionBox(range("03:00:00", "04:00:00"), WINDOW)).toEqual({ left: 0, width: 1 });
  });

  it("returns null for a selection outside the window", () => {
    expect(getSelectionBox(range("03:00:00", "03:05:00"), WINDOW)).toBeNull();
    expect(getSelectionBox(range("03:20:00", "03:25:00"), WINDOW)).toBeNull();
  });
});
