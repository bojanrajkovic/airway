import { DatePrecision } from "@airway/contract/notes/values";
import { describe, expect, it } from "vitest";
import { buildNotePrefill } from "../../src/notes/prefill.ts";

const ZONE = "America/New_York";
const EMPTY = {
  firstNight: null,
  lastNight: null,
  datePrecision: DatePrecision.Day,
  category: null,
  from: null,
  to: null,
  body: "",
};
// 03:12:00 to 03:17:00 on the morning of 2030-01-08 in New York.
const LINK = { night: "2030-01-07", from: "2030-01-08T08:12:00Z", to: "2030-01-08T08:17:00Z" };

describe("buildNotePrefill", () => {
  it("returns an empty form without a notice when the address has none of the three params", () => {
    expect(buildNotePrefill({}, ZONE)).toStrictEqual({ values: EMPTY, range: null, notice: null });
  });

  it("fills in the night and the range's clock times in the home zone", () => {
    expect(buildNotePrefill(LINK, ZONE)).toStrictEqual({
      values: {
        ...EMPTY,
        firstNight: Temporal.PlainDate.from("2030-01-07"),
        from: Temporal.PlainTime.from("03:12:00"),
        to: Temporal.PlainTime.from("03:17:00"),
      },
      range: {
        startsAt: Temporal.Instant.from("2030-01-08T08:12:00Z"),
        endsAt: Temporal.Instant.from("2030-01-08T08:17:00Z"),
      },
      notice: "The waveform viewer filled in the night and the time range.",
    });
  });

  it("returns the link's instants for a range in the repeated hour of the autumn clock change", () => {
    // 01:10 to 01:20 EST on 2030-11-03, the second time that the clocks show those times.
    const { values, range } = buildNotePrefill(
      { night: "2030-11-02", from: "2030-11-03T06:10:00Z", to: "2030-11-03T06:20:00Z" },
      ZONE,
    );

    expect(values.from).toStrictEqual(Temporal.PlainTime.from("01:10:00"));
    expect(range?.startsAt).toStrictEqual(Temporal.Instant.from("2030-11-03T06:10:00Z"));
  });

  it("accepts a range that starts when the night opens and ends when it closes", () => {
    // The night opens at noon on 2030-01-07 and closes at noon on 2030-01-08.
    expect(
      buildNotePrefill({ ...LINK, from: "2030-01-07T17:00:00Z", to: "2030-01-08T17:00:00Z" }, ZONE)
        .notice,
    ).toBe("The waveform viewer filled in the night and the time range.");
  });

  it.each([
    ["a missing night", { from: LINK.from, to: LINK.to }],
    ["a missing time", { night: LINK.night, from: LINK.from }],
    ["a night that isn't a date", { ...LINK, night: "last night" }],
    ["a time without an offset", { ...LINK, from: "2030-01-08T03:12:00" }],
    ["a start equal to the end", { ...LINK, from: LINK.to }],
    ["a start after the end", { ...LINK, from: LINK.to, to: LINK.from }],
    ["a start before the night opens", { ...LINK, from: "2030-01-07T16:59:59Z" }],
    ["an end after the night closes", { ...LINK, to: "2030-01-08T17:00:01Z" }],
  ])("returns an empty form with a notice for %s", (_, search) => {
    expect(buildNotePrefill(search, ZONE)).toStrictEqual({
      values: EMPTY,
      range: null,
      notice: "This link's night or time range isn't valid, so the form starts empty.",
    });
  });
});
