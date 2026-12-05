import { describe, expect, it } from "vitest";
import { type RangeError, toInstantRange } from "../../src/notes/toInstantRange.ts";

const ZONE = "America/New_York";
const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const time = (iso: string): Temporal.PlainTime => Temporal.PlainTime.from(iso);
type Nights = { first: string; last?: string };
type Range = { startsAt: string; endsAt: string };
const place = (nights: Nights, from: string, to: string): ReturnType<typeof toInstantRange> =>
  toInstantRange(
    {
      firstNight: date(nights.first),
      lastNight: nights.last === undefined ? null : date(nights.last),
      from: time(from),
      to: time(to),
    },
    ZONE,
  );
const range = (nights: Nights, from: string, to: string): Range =>
  place(nights, from, to)
    .map(({ startsAt, endsAt }) => ({ startsAt: startsAt.toString(), endsAt: endsAt.toString() }))
    ._unsafeUnwrap();
const refusal = (nights: Nights, from: string, to: string): RangeError =>
  place(nights, from, to)._unsafeUnwrapErr();

describe("toInstantRange", () => {
  it("puts times after midnight on the next day", () => {
    expect(range({ first: "2026-11-24" }, "23:30:00", "01:15:00")).toEqual({
      startsAt: "2026-11-25T04:30:00Z",
      endsAt: "2026-11-25T06:15:00Z",
    });
  });

  it("opens a winter night at 12:00 home time", () => {
    expect(range({ first: "2026-01-14" }, "12:00:00", "11:59:59")).toEqual({
      startsAt: "2026-01-14T17:00:00Z",
      endsAt: "2026-01-15T16:59:59Z",
    });
  });

  it("opens a summer night at 13:00 home time, so 12:30 falls on the next day", () => {
    expect(range({ first: "2026-07-14" }, "13:00:00", "12:30:00")).toEqual({
      startsAt: "2026-07-14T17:00:00Z",
      endsAt: "2026-07-15T16:30:00Z",
    });
  });

  it("returns skipped_time for a From in the skipped hour of the spring change", () => {
    expect(refusal({ first: "2026-03-07" }, "02:30:00", "03:15:00")).toEqual({
      kind: "skipped_time",
      field: "from",
      date: date("2026-03-08"),
      time: time("02:30:00"),
      clocksFrom: time("02:00:00"),
      clocksTo: time("03:00:00"),
    });
  });

  it("returns skipped_time for a From at the start of the hour that the spring clock change skips", () => {
    expect(refusal({ first: "2026-03-07" }, "02:00:00", "03:15:00")).toEqual({
      kind: "skipped_time",
      field: "from",
      date: date("2026-03-08"),
      time: time("02:00:00"),
      clocksFrom: time("02:00:00"),
      clocksTo: time("03:00:00"),
    });
  });

  it("accepts times on each side of the skipped hour", () => {
    expect(range({ first: "2026-03-07" }, "01:30:00", "03:15:00")).toEqual({
      startsAt: "2026-03-08T06:30:00Z",
      endsAt: "2026-03-08T07:15:00Z",
    });
  });

  it("opens the night of the spring change at 13:00 EDT", () => {
    expect(range({ first: "2026-03-08" }, "13:30:00", "12:30:00")).toEqual({
      startsAt: "2026-03-08T17:30:00Z",
      endsAt: "2026-03-09T16:30:00Z",
    });
  });

  it("uses the first 01:30 in the repeated hour of the autumn change", () => {
    expect(range({ first: "2026-10-31" }, "01:30:00", "03:00:00")).toEqual({
      startsAt: "2026-11-01T05:30:00Z",
      endsAt: "2026-11-01T08:00:00Z",
    });
  });

  it("places From on the first night and To on the last night", () => {
    expect(range({ first: "2026-09-14", last: "2026-09-20" }, "22:00:00", "07:00:00")).toEqual({
      startsAt: "2026-09-15T02:00:00Z",
      endsAt: "2026-09-21T11:00:00Z",
    });
  });

  it("places a To at the last night's opening time on that night's date when From is earlier", () => {
    expect(range({ first: "2026-01-12", last: "2026-01-14" }, "22:00:00", "12:00:00")).toEqual({
      startsAt: "2026-01-13T03:00:00Z",
      endsAt: "2026-01-14T17:00:00Z",
    });
  });

  it("ends a one-night range at the night's close when To equals the next night's opening time", () => {
    expect(range({ first: "2026-01-14" }, "22:00:00", "12:00:00")).toEqual({
      startsAt: "2026-01-15T03:00:00Z",
      endsAt: "2026-01-15T17:00:00Z",
    });
  });

  it("returns to_after_close when To, moved a day later, falls after the night's close", () => {
    const closes = Temporal.Instant.from("2026-01-15T17:00:00Z");

    expect(refusal({ first: "2026-01-14" }, "23:00:00", "22:00:00")).toEqual({
      kind: "to_after_close",
      closes,
    });
    expect(refusal({ first: "2026-01-14" }, "22:00:00", "12:30:00")).toEqual({
      kind: "to_after_close",
      closes,
    });
  });

  it("returns to_after_close for a To after the close on the night of the autumn change", () => {
    expect(refusal({ first: "2026-10-31" }, "22:00:00", "12:30:00")).toEqual({
      kind: "to_after_close",
      closes: Temporal.Instant.from("2026-11-01T17:00:00Z"),
    });
  });

  it("returns to_before_from when To equals From on a one-night note", () => {
    expect(refusal({ first: "2026-11-24" }, "03:00:00", "03:00:00")).toEqual({
      kind: "to_before_from",
    });
  });
});
