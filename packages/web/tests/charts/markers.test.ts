import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { toZonelessX } from "../../src/charts/axes.ts";
import {
  getBucketStart,
  groupMarkersByBucket,
  createNightRange,
  groupMarkersByTime,
  type Marker,
} from "../../src/charts/markers.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

describe("getBucketStart", () => {
  it.each([
    [SummaryStep.Night, "2026-11-25", "2026-11-25"],
    [SummaryStep.Week, "2026-11-23", "2026-11-23"],
    [SummaryStep.Week, "2026-11-29", "2026-11-23"],
    [SummaryStep.Month, "2026-11-01", "2026-11-01"],
    [SummaryStep.Month, "2026-11-30", "2026-11-01"],
  ])("puts a %s step's night %s in the bucket that starts on %s", (step, night, start) => {
    expect(getBucketStart(date(night), step).toString()).toBe(start);
  });
});

describe("groupMarkersByBucket", () => {
  const note = (night: string, label: string): Marker => ({
    kind: "note",
    night: date(night),
    label,
  });
  const settings = (night: string, label: string): Marker => ({
    kind: "settings",
    night: date(night),
    label,
  });

  it("groups markers by the bucket that contains their night, in axis order", () => {
    const buckets = ["2026-11-16", "2026-11-23", "2026-11-30"].map(date);
    const markers = [
      note("2026-11-28", "Sam swapped the mask cushion"),
      settings("2026-11-17", "EPR 3 → 2"),
      settings("2026-11-23", "Ramp off"),
    ];

    expect(groupMarkersByBucket(markers, SummaryStep.Week, buckets)).toEqual([
      { x: "2026-11-16", markers: [markers[1]] },
      { x: "2026-11-23", markers: [markers[2], markers[0]] },
    ]);
  });

  it("leaves out markers whose bucket isn't on the axis", () => {
    const buckets = ["2026-10-01", "2026-11-01"].map(date);

    expect(groupMarkersByBucket([note("2026-12-02", "Alex")], SummaryStep.Month, buckets)).toEqual(
      [],
    );
  });
});

describe("groupMarkersByTime", () => {
  const ZONE = "America/New_York";
  const INSTANT = createNightRange(
    {
      kind: "instant",
      from: Temporal.Instant.from("2026-10-01T00:00Z"),
      to: Temporal.Instant.from("2026-12-01T00:00Z"),
    },
    ZONE,
  );
  const ms = (iso: string): number => Temporal.Instant.from(iso).epochMilliseconds;
  const note = (night: string, label: string): Marker => ({
    kind: "note",
    night: date(night),
    label,
  });

  it("puts each marker on the earliest time in its noon-to-noon night", () => {
    // 11:45 EST on Nov 24 belongs to the night of Nov 23, and 12:00 EST to the night of Nov 24.
    const times = [ms("2026-11-24T16:45Z"), ms("2026-11-24T17:00Z"), ms("2026-11-24T03:15Z")];
    const markers = [note("2026-11-24", "Robin had a cold"), note("2026-11-23", "New cushion")];

    expect(groupMarkersByTime(markers, times, INSTANT)).toEqual([
      { x: ms("2026-11-24T03:15Z"), markers: [markers[1]] },
      { x: ms("2026-11-24T17:00Z"), markers: [markers[0]] },
    ]);
  });

  it("counts the morning after a fall-back night as part of that 25-hour night", () => {
    // Clocks fall back on Nov 1, 2026, so 11:30 EST that morning is 24.5 hours after noon EDT.
    const times = [ms("2026-11-01T16:30Z")];
    const markers = [note("2026-10-31", "Alex"), note("2026-11-01", "Sam")];

    expect(groupMarkersByTime(markers, times, INSTANT)).toEqual([
      { x: ms("2026-11-01T16:30Z"), markers: [markers[0]] },
    ]);
  });

  it("groups markers from the same night and leaves out a marker whose night has no data", () => {
    const times = [ms("2026-11-24T04:00Z")];
    const settings: Marker = { kind: "settings", night: date("2026-11-23"), label: "EPR 3 → 2" };
    const markers = [note("2026-11-23", "Alex"), settings, note("2026-11-25", "Sam")];

    expect(groupMarkersByTime(markers, times, INSTANT)).toEqual([
      { x: ms("2026-11-24T04:00Z"), markers: [markers[0], settings] },
    ]);
  });

  it("puts each marker on the first wall time in its noon-to-noon night", () => {
    const wall = (iso: string): number => toZonelessX(Temporal.PlainDateTime.from(iso));
    const range = createNightRange(
      {
        kind: "wall",
        from: Temporal.PlainDateTime.from("2026-11-23T22:00"),
        to: Temporal.PlainDateTime.from("2026-11-25T03:00"),
      },
      ZONE,
    );
    const times = [wall("2026-11-24T11:45"), wall("2026-11-24T12:00"), wall("2026-11-23T22:00")];
    const markers = [note("2026-11-24", "Robin had a cold"), note("2026-11-23", "New cushion")];

    expect(groupMarkersByTime(markers, times, range)).toEqual([
      { x: wall("2026-11-23T22:00"), markers: [markers[1]] },
      { x: wall("2026-11-24T12:00"), markers: [markers[0]] },
    ]);
  });

  it("puts each marker on its own date on a date axis", () => {
    const day = (iso: string): number => toZonelessX(date(iso));
    const range = createNightRange(
      { kind: "date", from: date("2026-11-23"), to: date("2026-11-25") },
      ZONE,
    );
    const times = [day("2026-11-23"), day("2026-11-24"), day("2026-11-25")];
    const markers = [note("2026-11-24", "Robin had a cold"), note("2026-11-26", "New cushion")];

    expect(groupMarkersByTime(markers, times, range)).toEqual([
      { x: day("2026-11-24"), markers: [markers[0]] },
    ]);
  });

  it("on a date axis with a week step, puts each marker on the week that contains its night", () => {
    const day = (iso: string): number => toZonelessX(date(iso));
    const range = createNightRange(
      { kind: "date", from: date("2026-11-16"), to: date("2026-11-30"), step: SummaryStep.Week },
      ZONE,
    );
    // Nov 16, 23, and 30, 2026, are Mondays.
    const times = [day("2026-11-16"), day("2026-11-23"), day("2026-11-30")];
    const markers = [note("2026-11-25", "Robin had a cold"), note("2026-11-29", "New cushion")];

    expect(groupMarkersByTime(markers, times, range)).toEqual([{ x: day("2026-11-23"), markers }]);
  });
});
