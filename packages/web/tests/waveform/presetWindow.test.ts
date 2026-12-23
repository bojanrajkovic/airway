import { describe, expect, it } from "vitest";
import type { TimeRange } from "../../src/waveform/extent.ts";
import {
  getPresetWindow,
  findSelectedPreset,
  WindowPreset,
} from "../../src/waveform/presetWindow.ts";

// Times are on the morning of 2030-01-08, in UTC.
const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-08T${time}Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });
// The night has two sessions with 20 minutes between them, from 05:00 to 05:20.
const SESSIONS = [range("03:00:00", "05:00:00"), range("05:20:00", "09:00:00")];
const EXTENT = range("03:00:00", "09:00:00");

describe("getPresetWindow", () => {
  it("returns a window of the preset's length around the current window's middle", () => {
    expect(
      getPresetWindow(WindowPreset.FiveMinutes, range("04:00:00", "04:30:00"), EXTENT, SESSIONS),
    ).toEqual(range("04:12:30", "04:17:30"));
    expect(
      getPresetWindow(WindowPreset.OneMinute, range("04:00:00", "04:30:00"), EXTENT, SESSIONS),
    ).toEqual(range("04:14:30", "04:15:30"));
    expect(
      getPresetWindow(WindowPreset.ThirtyMinutes, range("04:10:00", "04:20:00"), EXTENT, SESSIONS),
    ).toEqual(range("04:00:00", "04:30:00"));
  });

  it("moves the preset's window back inside the night at the night's start and end", () => {
    expect(
      getPresetWindow(WindowPreset.ThirtyMinutes, range("03:00:00", "03:05:00"), EXTENT, SESSIONS),
    ).toEqual(range("03:00:00", "03:30:00"));
    expect(
      getPresetWindow(WindowPreset.ThirtyMinutes, range("08:55:00", "09:00:00"), EXTENT, SESSIONS),
    ).toEqual(range("08:30:00", "09:00:00"));
  });

  it("returns the whole night for a night that is shorter than the preset", () => {
    const short = range("03:00:00", "03:20:00");

    expect(
      getPresetWindow(WindowPreset.ThirtyMinutes, range("03:05:00", "03:10:00"), short, [short]),
    ).toEqual(short);
  });

  it("returns the whole night for Night", () => {
    expect(
      getPresetWindow(WindowPreset.Night, range("04:00:00", "04:05:00"), EXTENT, SESSIONS),
    ).toEqual(EXTENT);
  });

  it("returns the session that contains the window's middle for Session", () => {
    expect(
      getPresetWindow(WindowPreset.Session, range("06:00:00", "06:05:00"), EXTENT, SESSIONS),
    ).toEqual(range("05:20:00", "09:00:00"));
  });

  it("returns the nearest session when the window's middle is between two sessions", () => {
    expect(
      getPresetWindow(WindowPreset.Session, range("05:02:00", "05:06:00"), EXTENT, SESSIONS),
    ).toEqual(range("03:00:00", "05:00:00"));
    expect(
      getPresetWindow(WindowPreset.Session, range("05:14:00", "05:18:00"), EXTENT, SESSIONS),
    ).toEqual(range("05:20:00", "09:00:00"));
  });

  it("returns the earlier session when the window's middle is equally far from both", () => {
    expect(
      getPresetWindow(WindowPreset.Session, range("05:08:00", "05:12:00"), EXTENT, SESSIONS),
    ).toEqual(range("03:00:00", "05:00:00"));
  });

  it("returns the window unchanged for Session on a night without sessions", () => {
    expect(
      getPresetWindow(WindowPreset.Session, range("04:00:00", "04:05:00"), EXTENT, []),
    ).toEqual(range("04:00:00", "04:05:00"));
  });
});

describe("findSelectedPreset", () => {
  it("returns the fixed-length preset that matches the window's length", () => {
    expect(findSelectedPreset(range("04:00:00", "04:01:00"), EXTENT, SESSIONS)).toBe(
      WindowPreset.OneMinute,
    );
    expect(findSelectedPreset(range("04:00:00.5", "04:05:00.5"), EXTENT, SESSIONS)).toBe(
      WindowPreset.FiveMinutes,
    );
    expect(findSelectedPreset(range("04:00:00", "04:30:00"), EXTENT, SESSIONS)).toBe(
      WindowPreset.ThirtyMinutes,
    );
  });

  it("returns Session for a window that is one of the sessions", () => {
    expect(findSelectedPreset(range("05:20:00", "09:00:00"), EXTENT, SESSIONS)).toBe(
      WindowPreset.Session,
    );
  });

  it("returns Night for the whole night, even when one session covers it", () => {
    expect(findSelectedPreset(EXTENT, EXTENT, SESSIONS)).toBe(WindowPreset.Night);
    expect(findSelectedPreset(EXTENT, EXTENT, [EXTENT])).toBe(WindowPreset.Night);
  });

  it("returns null for any other window", () => {
    expect(findSelectedPreset(range("04:00:00", "04:07:00"), EXTENT, SESSIONS)).toBeNull();
  });
});
