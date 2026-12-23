import { describe, expect, it } from "vitest";
import { SummaryStep } from "@airway/contract/api/summary";
import {
  buildAxisOption,
  formatAxisTitle,
  findClockChangeLines,
  findClockChanges,
  hasClockChange,
  pickInstantTicks,
  toZonelessX,
  type TimeAxis,
} from "../../src/charts/axes.ts";
import { formatInstant } from "../../src/lib/format.ts";

const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);
const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const wall = (iso: string): Temporal.PlainDateTime => Temporal.PlainDateTime.from(iso);

/** Returns the label of each tick that `pickInstantTicks` returns between `from` and `to`. */
function labels(from: string, to: string, zone: string, maxTicks: number): string[] {
  return pickInstantTicks(at(from), at(to), zone, maxTicks).map((tick) =>
    formatInstant(tick, zone),
  );
}

// The browser test project runs in Asia/Tokyo, so these tests fail if `pickInstantTicks` uses the
// device's zone.
describe("pickInstantTicks", () => {
  it("shows 1:00 AM twice with different abbreviations on the fall-back night", () => {
    expect(labels("2026-11-01T04:00Z", "2026-11-01T09:00Z", "America/New_York", 6)).toEqual([
      "12:00 AM EDT",
      "1:00 AM EDT",
      "1:00 AM EST",
      "2:00 AM EST",
      "3:00 AM EST",
      "4:00 AM EST",
    ]);
  });

  it("skips the missing hour on the spring-forward night", () => {
    expect(labels("2026-03-08T05:00Z", "2026-03-08T09:00Z", "America/New_York", 6)).toEqual([
      "12:00 AM EST",
      "1:00 AM EST",
      "3:00 AM EDT",
      "4:00 AM EDT",
      "5:00 AM EDT",
    ]);
  });

  it("places ticks in time order between the two 1:30 AMs on the fall-back night", () => {
    // The window runs from 1:30 AM EDT to 1:30 AM EST, which is an hour later.
    expect(labels("2026-11-01T05:30Z", "2026-11-01T06:30Z", "America/New_York", 6)).toEqual([
      "1:30 AM EDT",
      "1:45 AM EDT",
      "1:00 AM EST",
      "1:15 AM EST",
      "1:30 AM EST",
    ]);
  });

  it("places a tick at the instant when clocks spring forward and skips the missing hour", () => {
    // The window runs from 1:30 AM EST to 3:30 AM EDT, which is an hour later.
    expect(labels("2026-03-08T06:30Z", "2026-03-08T07:30Z", "America/New_York", 6)).toEqual([
      "1:30 AM EST",
      "1:45 AM EST",
      "3:00 AM EDT",
      "3:15 AM EDT",
      "3:30 AM EDT",
    ]);
  });

  it("picks the smallest step that produces at most maxTicks ticks", () => {
    expect(labels("2026-11-24T02:00Z", "2026-11-24T10:00Z", "America/New_York", 5)).toEqual([
      "10:00 PM EST",
      "12:00 AM EST",
      "2:00 AM EST",
      "4:00 AM EST",
    ]);
  });

  it("places ticks every minute in a five-minute window", () => {
    expect(labels("2026-11-24T08:12Z", "2026-11-24T08:17Z", "America/New_York", 6)).toEqual([
      "3:12 AM EST",
      "3:13 AM EST",
      "3:14 AM EST",
      "3:15 AM EST",
      "3:16 AM EST",
      "3:17 AM EST",
    ]);
  });

  it("places ticks on whole hours in a zone with a half-hour offset", () => {
    const ticks = pickInstantTicks(
      at("2026-11-24T15:10Z"),
      at("2026-11-24T18:40Z"),
      "Asia/Kolkata",
      6,
    );

    expect(
      ticks.map((tick) => tick.toZonedDateTimeISO("Asia/Kolkata").toPlainTime().toString()),
    ).toEqual(["21:00:00", "22:00:00", "23:00:00", "00:00:00"]);
  });

  it("places ticks at midnight across a week", () => {
    expect(labels("2026-11-23T05:00Z", "2026-11-29T05:00Z", "America/New_York", 8)).toHaveLength(7);
  });

  it("places a tick at each of six midnights in a range a little longer than six days", () => {
    // From 11:00 PM on Nov 22 to 1:00 AM on Nov 28.
    expect(labels("2026-11-23T04:00Z", "2026-11-28T06:00Z", "America/New_York", 6)).toHaveLength(6);
  });

  it("places ticks at every third midnight across thirteen nights", () => {
    // Every second midnight would be seven ticks, which is over the limit of six.
    expect(labels("2026-11-10T05:00Z", "2026-11-22T05:00Z", "America/New_York", 6)).toHaveLength(5);
  });

  it("places ticks at every fourteenth midnight across eleven weeks", () => {
    const ticks = pickInstantTicks(
      at("2026-09-07T04:00Z"),
      at("2026-11-23T05:00Z"),
      "America/New_York",
      6,
    );

    expect(
      ticks.map((tick) => tick.toZonedDateTimeISO("America/New_York").toPlainDateTime().toString()),
    ).toEqual([
      "2026-09-07T00:00:00",
      "2026-09-21T00:00:00",
      "2026-10-05T00:00:00",
      "2026-10-19T00:00:00",
      "2026-11-02T00:00:00",
      "2026-11-16T00:00:00",
    ]);
  });
});

describe("buildAxisOption", () => {
  /** Returns the label of each tick on an instant axis from `from` to `to` in New York. */
  function tickLabels(from: string, to: string): string[] {
    const option = buildAxisOption(
      { kind: "instant", from: at(from), to: at(to) },
      "America/New_York",
      6,
    );

    return option.type === "time"
      ? option.axisLabel.customValues.map((value) => option.axisLabel.formatter(value))
      : [];
  }

  it("labels every tick of one night with its time", () => {
    expect(tickLabels("2026-11-24T17:00Z", "2026-11-25T17:00Z")).toEqual([
      "12:00 PM",
      "6:00 PM",
      "12:00 AM",
      "6:00 AM",
      "12:00 PM",
    ]);
  });

  it("labels a tick at midnight with its date on an axis that covers more than one night", () => {
    expect(tickLabels("2026-11-23T17:00Z", "2026-11-25T17:00Z")).toEqual([
      "12:00 PM",
      "Nov 24",
      "12:00 PM",
      "Nov 25",
      "12:00 PM",
    ]);
  });

  /** Returns the label of each tick on `axis`, with at most six ticks and New York as the home zone. */
  function labelsOf(axis: TimeAxis): string[] {
    const option = buildAxisOption(axis, "America/New_York", 6);

    return option.type === "time"
      ? option.axisLabel.customValues.map((value) => option.axisLabel.formatter(value))
      : [];
  }

  it("labels each date without a time on a date axis that covers two dates", () => {
    expect(labelsOf({ kind: "date", from: date("2026-11-24"), to: date("2026-11-25") })).toEqual([
      "Nov 24",
      "Nov 25",
    ]);
  });

  it("labels every third date on a date axis that covers thirteen dates", () => {
    expect(labelsOf({ kind: "date", from: date("2026-11-01"), to: date("2026-11-13") })).toEqual([
      "Nov 1",
      "Nov 4",
      "Nov 7",
      "Nov 10",
      "Nov 13",
    ]);
  });

  it("labels the first day of every second month on a date axis that covers a year", () => {
    expect(labelsOf({ kind: "date", from: date("2026-01-15"), to: date("2026-12-15") })).toEqual([
      "Feb 1",
      "Apr 1",
      "Jun 1",
      "Aug 1",
      "Oct 1",
      "Dec 1",
    ]);
  });

  it("labels the same day of the year every few hundred years on a date axis that covers two thousand years", () => {
    expect(labelsOf({ kind: "date", from: date("0001-01-01"), to: date("2026-01-01") })).toEqual([
      "Jan 1\n1",
      "Jan 1\n339",
      "Jan 1\n677",
      "Jan 1\n1015",
      "Jan 1\n1353",
      "Jan 1\n1691",
    ]);
  });

  it("writes the year under the first tick and under the first tick of the next year on a date axis that covers two years", () => {
    expect(labelsOf({ kind: "date", from: date("2025-12-29"), to: date("2026-01-03") })).toEqual([
      "Dec 29\n2025",
      "Dec 30",
      "Dec 31",
      "Jan 1\n2026",
      "Jan 2",
      "Jan 3",
    ]);
  });

  it("writes the year under the first tick when every tick is in the axis's second year", () => {
    expect(labelsOf({ kind: "date", from: date("2025-12-15"), to: date("2026-06-15") })).toEqual([
      "Jan 1\n2026",
      "Feb 1",
      "Mar 1",
      "Apr 1",
      "May 1",
      "Jun 1",
    ]);
  });

  it("writes the year under the first tick and under the first tick of the next year on an instant axis that covers New Year in the home zone", () => {
    expect(tickLabels("2026-12-31T17:00Z", "2027-01-01T17:00Z")).toEqual([
      "12:00 PM\n2026",
      "6:00 PM",
      "12:00 AM\n2027",
      "6:00 AM",
      "12:00 PM",
    ]);
  });

  // The axis runs from 5:00 PM to 11:00 PM on Dec 31 in New York. In UTC, it covers New Year.
  it("labels every tick without a year on an instant axis that starts and ends in the same year in the home zone", () => {
    expect(tickLabels("2026-12-31T22:00Z", "2027-01-01T04:00Z")).toEqual([
      "6:00 PM",
      "8:00 PM",
      "10:00 PM",
    ]);
  });

  it("writes the year under the first tick and under the first tick of the next year on a wall axis that covers two years", () => {
    expect(
      labelsOf({ kind: "wall", from: wall("2026-12-31T22:00"), to: wall("2027-01-01T02:00") }),
    ).toEqual(["10:00 PM\n2026", "11:00 PM", "12:00 AM\n2027", "1:00 AM", "2:00 AM"]);
  });

  // Clocks in New York skip 02:00 to 03:00 on 2026-03-08.
  it("labels every hour on a wall axis with its time and no zone abbreviation, including an hour that the home zone's clocks skip", () => {
    expect(
      labelsOf({ kind: "wall", from: wall("2026-03-08T00:00"), to: wall("2026-03-08T04:00") }),
    ).toEqual(["12:00 AM", "1:00 AM", "2:00 AM", "3:00 AM", "4:00 AM"]);
  });
});

describe("hasClockChange", () => {
  const nights = [
    ["America/New_York", "an ordinary night", "2026-11-24T02:00Z", "2026-11-24T12:00Z", false],
    ["America/New_York", "the fall-back night", "2026-11-01T02:00Z", "2026-11-01T12:00Z", true],
    [
      "America/New_York",
      "the spring-forward night",
      "2026-03-08T03:00Z",
      "2026-03-08T12:00Z",
      true,
    ],
    ["Europe/London", "an ordinary night", "2026-11-24T21:00Z", "2026-11-25T07:00Z", false],
    ["Europe/London", "the fall-back night", "2026-10-24T21:00Z", "2026-10-25T07:00Z", true],
    ["Europe/London", "the spring-forward night", "2026-03-28T21:00Z", "2026-03-29T07:00Z", true],
  ] as const;

  it.each(nights.map(([zone, night, from, to, expected]) => ({ zone, night, from, to, expected })))(
    "in $zone, on $night, returns $expected",
    ({ zone, from, to, expected }) => {
      expect(hasClockChange(at(from), at(to), zone)).toBe(expected);
    },
  );
});

describe("findClockChanges", () => {
  const changes = (from: string, to: string): string[] =>
    findClockChanges(at(from), at(to), "America/New_York").map(String);

  it("returns the instant when clocks fall back", () => {
    expect(changes("2026-11-01T04:00Z", "2026-11-01T09:00Z")).toEqual(["2026-11-01T06:00:00Z"]);
  });

  it("returns no instants on an ordinary night", () => {
    expect(changes("2026-11-24T02:00Z", "2026-11-24T12:00Z")).toEqual([]);
  });

  it("returns both changes in a year", () => {
    expect(changes("2026-01-01T00:00Z", "2027-01-01T00:00Z")).toEqual([
      "2026-03-08T07:00:00Z",
      "2026-11-01T06:00:00Z",
    ]);
  });
});

describe("findClockChangeLines", () => {
  const zone = "America/New_York";
  const lines = (axis: TimeAxis): number[] =>
    findClockChangeLines(axis, buildAxisOption(axis, zone, 6), zone);
  const fallBack = at("2026-11-01T06:00Z").epochMilliseconds;

  it("returns the clock change on an instant axis whose ticks are times of day", () => {
    expect(
      lines({ kind: "instant", from: at("2026-10-31T16:00Z"), to: at("2026-11-01T17:00Z") }),
    ).toEqual([fallBack]);
  });

  it("returns no lines on an instant axis whose ticks are dates", () => {
    expect(
      lines({ kind: "instant", from: at("2026-10-26T04:00Z"), to: at("2026-11-09T05:00Z") }),
    ).toEqual([]);
  });

  // The axis runs from noon on Mar 7 to noon on Mar 10, and clocks spring forward on Mar 8. A
  // 12-hour step would produce seven ticks, and the limit is six. `pickInstantTicks` uses a one-day
  // step instead, so every tick is at midnight.
  it("returns no lines on a three-day instant axis whose ticks are all at midnight", () => {
    expect(
      lines({ kind: "instant", from: at("2026-03-07T17:00Z"), to: at("2026-03-10T16:00Z") }),
    ).toEqual([]);
  });

  it("returns no lines on a wall axis", () => {
    expect(
      lines({ kind: "wall", from: wall("2026-10-31T12:00"), to: wall("2026-11-01T12:00") }),
    ).toEqual([]);
  });

  it("returns no lines on a night axis", () => {
    expect(
      lines({
        kind: "night",
        step: SummaryStep.Night,
        buckets: [date("2026-10-31"), date("2026-11-01")],
      }),
    ).toEqual([]);
  });
});

describe("formatAxisTitle", () => {
  const instantAxis = (from: string, to: string) =>
    ({ kind: "instant", from: at(from), to: at(to) }) as const;

  it("shows the plain time on a night without a clock change", () => {
    const axis = instantAxis("2026-11-24T02:00Z", "2026-11-24T12:00Z");

    expect(
      formatAxisTitle(axis, at("2026-11-24T08:00Z").epochMilliseconds, "America/New_York"),
    ).toBe("3:00 AM");
  });

  it("shows the zone's abbreviation on the fall-back night", () => {
    const axis = instantAxis("2026-11-01T04:00Z", "2026-11-01T09:00Z");

    expect(
      formatAxisTitle(axis, at("2026-11-01T06:00Z").epochMilliseconds, "America/New_York"),
    ).toBe("1:00 AM EST");
  });

  it("shows the date before the time on an axis that covers more than one night", () => {
    const axis = instantAxis("2026-11-23T17:00Z", "2026-11-25T17:00Z");

    expect(
      formatAxisTitle(axis, at("2026-11-24T08:00Z").epochMilliseconds, "America/New_York"),
    ).toBe("Nov 24, 3:00 AM");
  });

  it("shows a point on a date axis as its date", () => {
    const axis: TimeAxis = { kind: "date", from: date("2026-11-24"), to: date("2026-11-30") };

    expect(formatAxisTitle(axis, toZonelessX(date("2026-11-25")), "America/New_York")).toBe(
      "Nov 25",
    );
  });

  it("shows a point on a wall axis as its date and wall time", () => {
    const axis: TimeAxis = {
      kind: "wall",
      from: wall("2026-03-08T00:00"),
      to: wall("2026-03-08T04:00"),
    };

    expect(formatAxisTitle(axis, toZonelessX(wall("2026-03-08T02:30")), "America/New_York")).toBe(
      "Mar 8, 2:30 AM",
    );
  });

  it("shows a week bucket as its first and last nights", () => {
    const axis: TimeAxis = { kind: "night", step: SummaryStep.Week, buckets: [] };

    expect(formatAxisTitle(axis, "2026-11-23", "America/New_York")).toBe("Nov 23 – 29");
  });

  it("shows a night bucket as its two dates", () => {
    const axis: TimeAxis = {
      kind: "night",
      step: SummaryStep.Night,
      buckets: [date("2026-11-23"), date("2026-11-24")],
    };

    expect(formatAxisTitle(axis, "2026-11-24", "America/New_York")).toBe(
      "Tue, Nov 24 → Wed, Nov 25",
    );
  });

  it("shows the year before the time on an instant axis that covers New Year in the home zone", () => {
    const axis = instantAxis("2026-12-31T17:00Z", "2027-01-01T17:00Z");

    expect(
      formatAxisTitle(axis, at("2027-01-01T08:00Z").epochMilliseconds, "America/New_York"),
    ).toBe("Jan 1, 2027, 3:00 AM");
  });

  it("shows the year of a point on a date axis that covers two years", () => {
    const axis: TimeAxis = { kind: "date", from: date("2026-12-29"), to: date("2027-01-03") };

    expect(formatAxisTitle(axis, toZonelessX(date("2027-01-01")), "America/New_York")).toBe(
      "Jan 1, 2027",
    );
  });

  it("shows the year of a point on a wall axis that covers two years", () => {
    const axis: TimeAxis = {
      kind: "wall",
      from: wall("2026-12-31T22:00"),
      to: wall("2027-01-01T04:00"),
    };

    expect(formatAxisTitle(axis, toZonelessX(wall("2027-01-01T02:30")), "America/New_York")).toBe(
      "Jan 1, 2027, 2:30 AM",
    );
  });

  it("shows the year of both dates of a night bucket when the buckets cover two years", () => {
    const axis: TimeAxis = {
      kind: "night",
      step: SummaryStep.Night,
      buckets: [date("2026-12-30"), date("2026-12-31"), date("2027-01-01")],
    };

    expect(formatAxisTitle(axis, "2026-12-31", "America/New_York")).toBe(
      "Thu, Dec 31, 2026 → Fri, Jan 1, 2027",
    );
  });

  // The last week runs from Dec 28, 2026 to Jan 3, 2027.
  it("shows the year of a week bucket when the last bucket ends in the next year", () => {
    const axis: TimeAxis = {
      kind: "night",
      step: SummaryStep.Week,
      buckets: [date("2026-12-21"), date("2026-12-28")],
    };

    expect(formatAxisTitle(axis, "2026-12-21", "America/New_York")).toBe("Dec 21 – 27, 2026");
    expect(formatAxisTitle(axis, "2026-12-28", "America/New_York")).toBe(
      "Dec 28, 2026 – Jan 3, 2027",
    );
  });
});
