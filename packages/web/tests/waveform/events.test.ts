import type { WaveformEvent } from "@airway/contract/api/waveform";
import { Adjustment, EventType } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import { getEventEnd, eventsIn, listEventNotes } from "../../src/waveform/events.ts";
import { at, stretch } from "../support/waveform.ts";

const event = (time: string, seconds: number | null): WaveformEvent => ({
  ts: at(time),
  type: EventType.ObstructiveApnea,
  duration: seconds === null ? null : Temporal.Duration.from({ seconds }),
  outsideMaskOn: false,
  excludedBy: null,
});

describe("getEventEnd", () => {
  it("is the event's start plus its duration", () => {
    expect(getEventEnd(event("03:13:10", 14))).toBe(at("03:13:24").epochMilliseconds);
  });

  it("is the event's time for an event without a duration", () => {
    expect(getEventEnd(event("03:13:10", null))).toBe(at("03:13:10").epochMilliseconds);
  });
});

describe("eventsIn", () => {
  const range = stretch("03:12:00", "03:17:00");

  it("keeps the events that start inside the range, in their original order", () => {
    const events = [event("03:12:00", 10), event("03:14:00", null), event("03:16:59", 20)];

    expect(eventsIn(events, range)).toStrictEqual(events);
  });

  it("keeps an event that starts before the range and ends at or after the range's start", () => {
    const events = [event("03:11:50", 10), event("03:11:40", 30)];

    expect(eventsIn(events, range)).toStrictEqual(events);
  });

  it("drops an event that ends before the range starts", () => {
    expect(eventsIn([event("03:11:40", 19), event("03:11:59", null)], range)).toStrictEqual([]);
  });

  it("drops an event that starts at or after the range's end", () => {
    expect(eventsIn([event("03:17:00", 10), event("03:18:00", null)], range)).toStrictEqual([]);
  });
});

describe("listEventNotes", () => {
  it("returns an empty list for an event during mask-on time that the adjusted AHI includes", () => {
    expect(listEventNotes({ outsideMaskOn: false, excludedBy: null })).toStrictEqual([]);
  });

  it("lists `mask off` before the reason that the adjusted AHI excludes the event", () => {
    expect(
      listEventNotes({ outsideMaskOn: true, excludedBy: Adjustment.HoseDisconnected }),
    ).toStrictEqual(["mask off", "hose disconnected"]);
  });
});
