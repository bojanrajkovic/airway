import { describe, expect, it } from "vitest";
import { clampRange, gapsIn, getNightExtent, type TimeRange } from "../../src/waveform/extent.ts";

// Times are on the morning of 2030-01-08, in UTC.
const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-08T${time}Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });

describe("getNightExtent", () => {
  it("returns the stretch from the earliest start to the latest end among the sessions and recordings", () => {
    const extent = getNightExtent({
      sessions: [range("03:00:00", "05:00:00"), range("05:10:00", "09:00:00")],
      segments: [range("03:00:30", "05:00:00"), range("05:10:00", "09:02:00")],
    });

    expect(extent).toEqual(range("03:00:00", "09:02:00"));
  });

  it("returns null for a night without sessions or recordings", () => {
    expect(getNightExtent({ sessions: [], segments: [] })).toBeNull();
  });
});

describe("clampRange", () => {
  const extent = range("03:00:00", "09:00:00");

  it("returns a range unchanged when it's inside the extent and in whole seconds", () => {
    expect(clampRange(range("03:12:00", "03:17:00"), extent)).toEqual(
      range("03:12:00", "03:17:00"),
    );
  });

  it("rounds the start down and the end up to whole seconds", () => {
    expect(clampRange(range("03:12:00.4", "03:12:00.6"), extent)).toEqual(
      range("03:12:00", "03:12:01"),
    );
  });

  it("returns only the part of a range that's inside the extent", () => {
    const noonToNoon = {
      from: Temporal.Instant.from("2030-01-07T18:00:00Z"),
      to: Temporal.Instant.from("2030-01-08T18:00:00Z"),
    };

    expect(clampRange(noonToNoon, extent)).toEqual(extent);
    expect(clampRange(range("02:00:00", "03:30:00"), extent)).toEqual(
      range("03:00:00", "03:30:00"),
    );
  });

  it("returns the extent for a range outside it", () => {
    expect(clampRange(range("10:00:00", "10:05:00"), extent)).toEqual(extent);
    expect(clampRange(range("09:00:00", "09:05:00"), extent)).toEqual(extent);
  });

  it("returns its own result unchanged, even when the extent's edges aren't whole seconds", () => {
    const uneven = range("03:00:00.5", "09:00:00.5");
    const clamped = clampRange(range("02:00:00", "10:00:00"), uneven);

    expect(clamped).toEqual(uneven);
    expect(clampRange(clamped, uneven)).toEqual(clamped);
  });
});

describe("gapsIn", () => {
  const segments = [range("03:00:00", "03:50:00"), range("03:58:00", "05:00:00")];

  it("returns an empty list for a range inside one recording", () => {
    expect(gapsIn(range("03:12:00", "03:17:00"), segments)).toEqual([]);
  });

  it("returns the stretch between two recordings", () => {
    expect(gapsIn(range("03:40:00", "04:10:00"), segments)).toEqual([
      range("03:50:00", "03:58:00"),
    ]);
  });

  it("returns the stretches before the first recording and after the last", () => {
    expect(gapsIn(range("02:55:00", "05:05:00"), segments)).toEqual([
      range("02:55:00", "03:00:00"),
      range("03:50:00", "03:58:00"),
      range("05:00:00", "05:05:00"),
    ]);
  });

  it("returns the whole range when no recording overlaps it", () => {
    expect(gapsIn(range("03:51:00", "03:57:00"), segments)).toEqual([
      range("03:51:00", "03:57:00"),
    ]);
    expect(gapsIn(range("03:51:00", "03:57:00"), [])).toEqual([range("03:51:00", "03:57:00")]);
  });

  it("merges overlapping recordings and ignores the order of `segments`", () => {
    const overlapping = [range("03:30:00", "04:30:00"), range("03:00:00", "03:40:00")];

    expect(gapsIn(range("03:10:00", "04:40:00"), overlapping)).toEqual([
      range("04:30:00", "04:40:00"),
    ]);
  });
});
