import type { WaveformEvent } from "@airway/contract/api/waveform";
import { EventType } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import type { WaveformData, WaveformPiece } from "../../src/waveform/model.ts";
import { eventsAt, valueAt, createWaveformTooltip } from "../../src/waveform/tooltip.ts";
import { at, OVERVIEW, stretch, windowData } from "../support/waveform.ts";

const ZONE = "America/New_York";
const ms = (time: string): number => at(time).epochMilliseconds;

describe("valueAt", () => {
  const samples: WaveformPiece = {
    kind: "samples",
    start: at("03:12:00"),
    step: 2000,
    values: [5, 6, 7],
  };
  const ranges: WaveformPiece = {
    kind: "range",
    start: at("03:20:00"),
    step: 1000,
    min: [-10, -8],
    max: [14, 12],
  };

  it("returns the sample nearest to the time", () => {
    expect(valueAt([samples], ms("03:12:02"))).toStrictEqual([6, 6]);
    expect(valueAt([samples], ms("03:12:02.900"))).toStrictEqual([6, 6]);
    expect(valueAt([samples], ms("03:12:03.100"))).toStrictEqual([7, 7]);
  });

  it("returns the lowest and highest values of the bucket that contains the time", () => {
    expect(valueAt([samples, ranges], ms("03:20:00.999"))).toStrictEqual([-10, 14]);
    expect(valueAt([samples, ranges], ms("03:20:01"))).toStrictEqual([-8, 12]);
  });

  it("returns null for a time before, between, or after the pieces", () => {
    expect(valueAt([samples, ranges], ms("03:11:58"))).toBeNull();
    expect(valueAt([samples, ranges], ms("03:15:00"))).toBeNull();
    expect(valueAt([samples, ranges], ms("03:20:02"))).toBeNull();
  });
});

describe("eventsAt", () => {
  const apnea: WaveformEvent = {
    ts: at("03:13:10"),
    type: EventType.ObstructiveApnea,
    duration: Temporal.Duration.from({ seconds: 14 }),
    outsideMaskOn: false,
    excludedBy: null,
  };
  const hypopnea: WaveformEvent = {
    ts: at("03:15:30"),
    type: EventType.Hypopnea,
    duration: null,
    outsideMaskOn: false,
    excludedBy: null,
  };

  it("returns an event with a duration for a time from its start to its end", () => {
    expect(eventsAt([apnea, hypopnea], ms("03:13:10"), 0)).toStrictEqual([apnea]);
    expect(eventsAt([apnea, hypopnea], ms("03:13:24"), 0)).toStrictEqual([apnea]);
    expect(eventsAt([apnea, hypopnea], ms("03:13:09"), 0)).toStrictEqual([]);
    expect(eventsAt([apnea, hypopnea], ms("03:13:25"), 0)).toStrictEqual([]);
  });

  it("returns an event without a duration for a time within `near` milliseconds of the event's time", () => {
    expect(eventsAt([apnea, hypopnea], ms("03:15:29"), 1000)).toStrictEqual([hypopnea]);
    expect(eventsAt([apnea, hypopnea], ms("03:15:31"), 1000)).toStrictEqual([hypopnea]);
    expect(eventsAt([apnea, hypopnea], ms("03:15:32"), 1000)).toStrictEqual([]);
  });
});

describe("createWaveformTooltip", () => {
  const range = stretch("03:12:00", "03:17:00");
  const start = at("03:12:00");
  // One bucket of one second for flow and pressure, and one sample for leak and flow limitation.
  const data: WaveformData = {
    signals: {
      flow: {
        unit: "L/min",
        pieces: [{ kind: "range", start, step: 1000, min: [-10], max: [14] }],
      },
      pressure: {
        unit: "cmH2O",
        pieces: [{ kind: "range", start, step: 1000, min: [9.94], max: [10.06] }],
      },
      leak: { unit: "L/min", pieces: [{ kind: "samples", start, step: 2000, values: [5] }] },
      flow_limitation: {
        unit: "",
        pieces: [{ kind: "samples", start, step: 2000, values: [0.8] }],
      },
    },
    events: OVERVIEW.events,
  };
  const stretches = {
    gaps: [stretch("03:14:00", "03:14:30")],
    disconnections: [stretch("03:16:00", "03:16:10")],
  };
  /** Returns the text of the tooltip for `shown` at a clock time, with a `|` between elements. */
  const text = (shown: WaveformData, time: string): string =>
    createWaveformTooltip(
      shown,
      range,
      ZONE,
      stretches,
    )([{ axisValue: ms(time) }])
      .replaceAll(/<[^>]+>/gv, "|")
      .replaceAll(/\|+/gv, "|");

  it("shows the time with seconds, then each lane's lowest and highest values or its sample", () => {
    expect(text(data, "03:12:00.500")).toBe(
      "|3:12:00 AM EST|Flow|-10 – 14 L/min|Pressure|9.9 – 10.1 cmH2O|Leak|5 L/min|Flow limitation|0.80|",
    );
  });

  it("shows an en dash for a lane without a value at the time", () => {
    expect(text(data, "03:12:30")).toBe(
      "|3:12:30 AM EST|Flow|–|Pressure|–|Leak|–|Flow limitation|–|",
    );
  });

  it("shows the name, start, and end of a gap or disconnection at or near the time", () => {
    const gap = "|No recording|3:14:00 AM – 3:14:30 AM EST|";

    expect(text(data, "03:14:15")).toContain(gap);
    // The nearest sample to the pointer can be just before the gap.
    expect(text(data, "03:13:59")).toContain(gap);
    expect(text(data, "03:13:55")).not.toContain("No recording");
    expect(text(data, "03:16:05")).toContain("|Hose disconnected|3:16:00 AM – 3:16:10 AM EST|");
  });

  it("shows an event before the lanes, with its duration in seconds", () => {
    expect(text(data, "03:13:15")).toContain("|3:13:15 AM EST|Obstructive apnea|14 s|Flow|");
  });

  it("shows an event without a duration when the time is near the event's time", () => {
    expect(text(data, "03:15:30.500")).toContain("|3:15:30 AM EST|Hypopnea|Flow|");
    expect(text(data, "03:15:40")).not.toContain("Hypopnea");
  });

  it("shows `mask off` for an event outside every mask-on period", () => {
    const [apnea] = OVERVIEW.events;
    const events = apnea === undefined ? [] : [{ ...apnea, outsideMaskOn: true }];

    expect(text({ ...data, events }, "03:13:15")).toContain("|Obstructive apnea|14 s · mask off|");
  });

  it("shows hundredths of a second when flow has a piece of raw samples", () => {
    const short = stretch("03:13:05", "03:13:15");

    expect(text(windowData(short), "03:13:06.480")).toContain("|3:13:06.48 AM EST|");
  });

  it("returns an empty string when ECharts passes an empty list of points", () => {
    expect(createWaveformTooltip(data, range, ZONE, stretches)([])).toBe("");
  });
});
