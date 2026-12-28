import type { WaveformEvent } from "@airway/contract/api/waveform";
import { EventType } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import { getAdjacentEventWindow, Direction } from "../../src/waveform/adjacentEvent.ts";
import type { TimeRange } from "../../src/waveform/extent.ts";

// Times are on the morning of 2030-01-08, in UTC.
const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-08T${time}Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });
const event = (time: string, seconds: number | null): WaveformEvent => ({
  ts: at(time),
  type: EventType.ObstructiveApnea,
  duration: seconds === null ? null : Temporal.Duration.from({ seconds }),
  outsideMaskOn: false,
  excludedBy: null,
});

const EXTENT = range("03:00:00", "09:00:00");
// The events' middles are at 04:00:10, 05:00:00, and 06:00:30.
const EVENTS = [event("04:00:00", 20), event("05:00:00", null), event("06:00:00", 60)];

describe("getAdjacentEventWindow", () => {
  it("centers the window on the middle of the nearest event after the window's middle", () => {
    expect(
      getAdjacentEventWindow(EVENTS, range("04:28:00", "04:32:00"), EXTENT, Direction.Next),
    ).toEqual(range("04:58:00", "05:02:00"));
    expect(
      getAdjacentEventWindow(EVENTS, range("05:10:00", "05:12:00"), EXTENT, Direction.Next),
    ).toEqual(range("05:59:30", "06:01:30"));
  });

  it("centers the window on the middle of the nearest event before the window's middle", () => {
    expect(
      getAdjacentEventWindow(EVENTS, range("04:28:00", "04:32:00"), EXTENT, Direction.Previous),
    ).toEqual(range("03:58:10", "04:02:10"));
    expect(
      getAdjacentEventWindow(EVENTS, range("05:10:00", "05:12:00"), EXTENT, Direction.Previous),
    ).toEqual(range("04:59:00", "05:01:00"));
  });

  it("returns null when no event is after the window's middle, or none is before it", () => {
    expect(
      getAdjacentEventWindow(EVENTS, range("07:00:00", "07:05:00"), EXTENT, Direction.Next),
    ).toBeNull();
    expect(
      getAdjacentEventWindow(EVENTS, range("03:10:00", "03:15:00"), EXTENT, Direction.Previous),
    ).toBeNull();
  });

  it("returns null for a night without events", () => {
    const window = range("04:28:00", "04:32:00");

    expect(getAdjacentEventWindow([], window, EXTENT, Direction.Next)).toBeNull();
    expect(getAdjacentEventWindow([], window, EXTENT, Direction.Previous)).toBeNull();
  });

  it("skips the event that the window is already centered on", () => {
    const centered = range("04:58:00", "05:02:00");

    expect(getAdjacentEventWindow(EVENTS, centered, EXTENT, Direction.Next)).toEqual(
      range("05:58:30", "06:02:30"),
    );
    expect(getAdjacentEventWindow(EVENTS, centered, EXTENT, Direction.Previous)).toEqual(
      range("03:58:10", "04:02:10"),
    );
  });

  it("skips the centered event when the window's middle is a fraction of a second from the event's", () => {
    // The event's middle is at 05:00:00.4, and the window's middle is at 05:00:00.
    const events = [event("04:00:00", 20), event("05:00:00.400", null), event("06:00:00", 60)];
    const centered = range("04:58:00", "05:02:00");

    expect(getAdjacentEventWindow(events, centered, EXTENT, Direction.Next)).toEqual(
      range("05:58:30", "06:02:30"),
    );

    // The event's middle is at 04:59:59.6.
    const earlier = [event("04:00:00", 20), event("04:59:59.600", null), event("06:00:00", 60)];

    expect(getAdjacentEventWindow(earlier, centered, EXTENT, Direction.Previous)).toEqual(
      range("03:58:10", "04:02:10"),
    );
  });

  it("rounds the window to whole seconds and keeps its length", () => {
    expect(
      getAdjacentEventWindow(
        [event("05:00:00.400", null)],
        range("04:28:00", "04:32:00"),
        EXTENT,
        Direction.Next,
      ),
    ).toEqual(range("04:58:00", "05:02:00"));
  });

  it("orders overlapping events by their middles", () => {
    // The first event starts earlier and has the later middle: 05:00:30 against 05:00:15.
    const events = [event("05:00:00", 60), event("05:00:10", 10)];
    const window = range("04:28:00", "04:32:00");
    const first = range("04:58:15", "05:02:15");
    const second = range("04:58:30", "05:02:30");

    expect(getAdjacentEventWindow(events, window, EXTENT, Direction.Next)).toEqual(first);
    expect(getAdjacentEventWindow(events, first, EXTENT, Direction.Next)).toEqual(second);
    expect(getAdjacentEventWindow(events, second, EXTENT, Direction.Next)).toBeNull();
    expect(getAdjacentEventWindow(events, second, EXTENT, Direction.Previous)).toEqual(first);
  });

  it("skips every event that shares the centered event's middle", () => {
    const events = [event("05:00:00", null), event("05:00:00", null), event("06:00:00", null)];

    expect(
      getAdjacentEventWindow(events, range("04:58:00", "05:02:00"), EXTENT, Direction.Next),
    ).toEqual(range("05:58:00", "06:02:00"));
  });

  it("keeps the window inside the night for an event near the night's start or end", () => {
    const events = [event("03:01:00", null), event("08:59:00", null)];
    const window = range("05:00:00", "05:10:00");

    expect(getAdjacentEventWindow(events, window, EXTENT, Direction.Previous)).toEqual(
      range("03:00:00", "03:10:00"),
    );
    expect(getAdjacentEventWindow(events, window, EXTENT, Direction.Next)).toEqual(
      range("08:50:00", "09:00:00"),
    );
  });

  it("returns null when the window is at the night's start or end and already shows the event", () => {
    const events = [event("03:01:00", null), event("03:02:00", null), event("08:59:00", null)];

    expect(
      getAdjacentEventWindow(events, range("03:00:00", "03:10:00"), EXTENT, Direction.Previous),
    ).toBeNull();
    expect(
      getAdjacentEventWindow(events, range("08:50:00", "09:00:00"), EXTENT, Direction.Next),
    ).toBeNull();
  });

  it("returns null in both directions when the window is the whole night", () => {
    expect(getAdjacentEventWindow(EVENTS, EXTENT, EXTENT, Direction.Next)).toBeNull();
    expect(getAdjacentEventWindow(EVENTS, EXTENT, EXTENT, Direction.Previous)).toBeNull();
  });
});
