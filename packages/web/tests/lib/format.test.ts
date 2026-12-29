import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatCell,
  formatCount,
  formatDayTime,
  formatDuration,
  formatInstant,
  formatMeasure,
  formatSeconds,
  formatTimeAgo,
  formatTimeRange,
  formatWallTime,
  formatNightLabel,
  formatRangeLabel,
  getTimeFormat,
} from "../../src/lib/format.ts";

// Node's Intl puts thin spaces around the en dash of a date range.
const DASH = "\u2009–\u2009";
const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);

/** Formats an instant every 15 minutes from `from` until `to`. */
function everyQuarterHour(from: string, to: string, zone: string): string[] {
  const times: string[] = [];

  for (let instant = at(from); Temporal.Instant.compare(instant, at(to)) < 0;) {
    times.push(formatInstant(instant, zone));
    instant = instant.add({ minutes: 15 });
  }

  return times;
}

describe.each([
  {
    zone: "America/New_York",
    fallBack: { first: "2026-11-01T05:30Z", second: "2026-11-01T06:30Z" },
    repeated: ["1:30 AM EDT", "1:30 AM EST"],
    springForward: { from: "2026-03-08T05:00Z", to: "2026-03-08T09:00Z" },
    skippedHour: "2:",
    gapEdges: ["1:45 AM EST", "3:00 AM EDT"],
  },
  {
    zone: "Europe/London",
    fallBack: { first: "2026-10-25T00:30Z", second: "2026-10-25T01:30Z" },
    repeated: ["1:30 AM BST", "1:30 AM GMT"],
    springForward: { from: "2026-03-29T00:00Z", to: "2026-03-29T03:00Z" },
    skippedHour: "1:",
    gapEdges: ["12:45 AM GMT", "2:00 AM BST"],
  },
])(
  "formatInstant in $zone",
  ({ zone, fallBack, repeated, springForward, skippedHour, gapEdges }) => {
    it("formats the fall-back night's two 1:30s with different abbreviations", () => {
      expect([
        formatInstant(at(fallBack.first), zone),
        formatInstant(at(fallBack.second), zone),
      ]).toEqual(repeated);
    });

    it("skips the missing hour on the spring-forward night", () => {
      const times = everyQuarterHour(springForward.from, springForward.to, zone);

      expect(times.filter((time) => time.startsWith(skippedHour))).toEqual([]);
      // The last time before the gap and the first time after it are 15 minutes apart, so they're
      // adjacent in the list.
      expect(times.join(", ")).toContain(gapEdges.join(", "));
    });

    it("writes midnight as 12:00 AM", () => {
      const midnight = Temporal.PlainDate.from("2026-01-15").toZonedDateTime(zone).toInstant();

      expect(formatInstant(midnight, zone)).toMatch(/^12:00 AM /v);
    });
  },
);

describe("formatTimeRange", () => {
  const zone = "America/New_York";

  it("shows seconds and one abbreviation when both ends have the same abbreviation", () => {
    expect(formatTimeRange(at("2026-11-25T08:13:30Z"), at("2026-11-25T08:14:10Z"), zone)).toBe(
      "3:13:30 AM – 3:14:10 AM EST",
    );
  });

  it("shows each end's abbreviation across the fall-back change", () => {
    expect(formatTimeRange(at("2026-11-01T05:30:00Z"), at("2026-11-01T06:10:00Z"), zone)).toBe(
      "1:30:00 AM EDT – 1:10:00 AM EST",
    );
  });
});

describe("formatSeconds", () => {
  const zone = "America/New_York";

  it("shows the seconds and the zone's abbreviation", () => {
    expect(formatSeconds(at("2026-11-25T08:15:30.48Z"), zone, false)).toBe("3:15:30 AM EST");
  });

  it("shows the seconds with two decimals when `hundredths` is true", () => {
    expect(formatSeconds(at("2026-11-25T08:15:30.48Z"), zone, true)).toBe("3:15:30.48 AM EST");
  });
});

describe("formatNightLabel", () => {
  it.each([
    ["2026-11-24", "Tue, Nov 24 → Wed, Nov 25"],
    ["2026-11-30", "Mon, Nov 30 → Tue, Dec 1"],
    ["2026-12-31", "Thu, Dec 31 → Fri, Jan 1"],
    ["2028-02-28", "Mon, Feb 28 → Tue, Feb 29"],
  ])("labels the night of %s as %s", (night, label) => {
    expect(formatNightLabel(Temporal.PlainDate.from(night))).toBe(label);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "0h 0m"],
    [7 * 3600 + 42 * 60, "7h 42m"],
    [7 * 3600 + 41 * 60 + 30, "7h 42m"],
    [59 * 60 + 29, "0h 59m"],
    [59 * 60 + 30, "1h 0m"],
    [26 * 3600 + 5 * 60, "26h 5m"],
  ])("formats %d seconds as %s", (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});

describe("formatMeasure", () => {
  it("rounds to the unit's decimals and adds the unit", () => {
    expect(formatMeasure(4.16, { unit: "min", decimals: 1 })).toBe("4.2 min");
  });

  it("pads to the unit's decimals", () => {
    expect(formatMeasure(12, { unit: "L/min", decimals: 2 })).toBe("12.00 L/min");
  });

  it("omits the decimal point when the unit has 0 decimals", () => {
    expect(formatMeasure(3.4, { unit: "events", decimals: 0 })).toBe("3 events");
  });

  it("groups thousands", () => {
    expect(formatMeasure(1234.5, { unit: "mL", decimals: 1 })).toBe("1,234.5 mL");
  });

  it("writes null as an en dash", () => {
    expect(formatMeasure(null, { unit: "min", decimals: 1 })).toBe("–");
  });

  it("writes a negative value that rounds to zero as 0", () => {
    expect(formatMeasure(-0.2, { unit: "L/min", decimals: 0 })).toBe("0 L/min");
    expect(formatMeasure(-10.2, { unit: "L/min", decimals: 0 })).toBe("-10 L/min");
  });
});

describe("formatCount", () => {
  it.each([
    [0, "0 nights"],
    [1, "1 night"],
    [2, "2 nights"],
    [1204, "1,204 nights"],
  ])('formats %i as "%s"', (count, text) => {
    expect(formatCount(count, "night")).toBe(text);
  });
});

describe("formatRangeLabel", () => {
  const range = (step: SummaryStep, from: string, to: string): SummaryRange => ({
    step,
    from: Temporal.PlainDate.from(from),
    to: Temporal.PlainDate.from(to),
  });

  it.each([
    {
      step: SummaryStep.Night,
      from: "2026-09-03",
      buckets: 90,
      label: `Sep 3${DASH}Dec 1, 2026 · 90 nights`,
    },
    {
      step: SummaryStep.Week,
      from: "2026-09-03",
      buckets: 14,
      label: `Sep 3${DASH}Dec 1, 2026 · 14 weeks`,
    },
    {
      step: SummaryStep.Month,
      from: "2026-06-04",
      buckets: 7,
      label: `Jun 4${DASH}Dec 1, 2026 · 7 months`,
    },
  ])("labels a $step range inside one year", ({ step, from, buckets, label }) => {
    expect(formatRangeLabel(range(step, from, "2026-12-01"), buckets)).toBe(label);
  });

  it("writes both years for a range across two years", () => {
    expect(formatRangeLabel(range(SummaryStep.Week, "2026-12-01", "2027-01-31"), 10)).toBe(
      `Dec 1, 2026${DASH}Jan 31, 2027 · 10 weeks`,
    );
  });

  it("writes one date for a range of one night", () => {
    expect(formatRangeLabel(range(SummaryStep.Night, "2026-11-02", "2026-11-02"), 1)).toBe(
      "Nov 2, 2026 · 1 night",
    );
  });

  it.each([
    [SummaryStep.Week, "1 week"],
    [SummaryStep.Month, "1 month"],
  ])("writes a single %s bucket in the singular", (step, count) => {
    expect(formatRangeLabel(range(step, "2026-11-02", "2026-11-04"), 1)).toBe(
      `Nov 2${DASH}4, 2026 · ${count}`,
    );
  });
});

describe("formatCell", () => {
  const zone = "America/New_York";

  it.each([
    { cell: 1204, unit: undefined, text: "1,204" },
    { cell: 21.43, unit: { unit: "s", decimals: 1 }, text: "21.4" },
    { cell: null, unit: undefined, text: "–" },
    { cell: "resmed", unit: undefined, text: "resmed" },
    { cell: true, unit: undefined, text: "true" },
    { cell: Temporal.PlainDate.from("2026-12-01"), unit: undefined, text: "Dec 1" },
    { cell: at("2026-12-02T10:14Z"), unit: undefined, text: "Dec 2, 5:14 AM EST" },
    {
      cell: Temporal.PlainDateTime.from("2026-12-02T05:14"),
      unit: undefined,
      text: "Dec 2, 5:14 AM",
    },
    { cell: Temporal.PlainTime.from("21:00"), unit: undefined, text: "9:00 PM" },
  ])("writes $cell as $text", ({ cell, unit, text }) => {
    expect(formatCell(cell, unit, zone)).toBe(text);
  });

  it.each([
    { cell: at("2026-12-02T10:14:07Z"), text: "Dec 2, 5:14:07 AM EST" },
    { cell: at("2026-12-02T10:14Z"), text: "Dec 2, 5:14:00 AM EST" },
    { cell: Temporal.PlainDateTime.from("2026-12-02T05:14"), text: "Dec 2, 5:14:00 AM" },
    { cell: Temporal.PlainTime.from("21:00"), text: "9:00:00 PM" },
    { cell: Temporal.PlainDate.from("2026-12-01"), text: "Dec 1" },
  ])("writes $cell with seconds as $text", ({ cell, text }) => {
    expect(formatCell(cell, undefined, zone, { seconds: true, year: false })).toBe(text);
  });

  it.each([
    { cell: at("2026-12-02T10:14Z"), text: "Dec 2, 2026, 5:14 AM EST" },
    { cell: Temporal.PlainDateTime.from("2026-12-02T05:14"), text: "Dec 2, 2026, 5:14 AM" },
    { cell: Temporal.PlainDate.from("2026-12-01"), text: "Dec 1, 2026" },
    { cell: Temporal.PlainTime.from("21:00"), text: "9:00 PM" },
  ])("writes $cell with the year as $text", ({ cell, text }) => {
    expect(formatCell(cell, undefined, zone, { seconds: false, year: true })).toBe(text);
  });

  it("with the default format, writes the seconds of a date and time without a zone when the time has a second other than 0", () => {
    expect(formatCell(Temporal.PlainDateTime.from("2026-12-02T05:14:07"), undefined, zone)).toBe(
      "Dec 2, 5:14:07 AM",
    );
  });
});

describe("getTimeFormat", () => {
  const zone = "America/New_York";
  const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
  const wall = (iso: string): Temporal.PlainDateTime => Temporal.PlainDateTime.from(iso);

  it("sets seconds and year to false for values on whole minutes in one year", () => {
    expect(getTimeFormat([at("2026-12-02T10:14Z"), null, at("2026-03-02T10:15Z")], zone)).toEqual({
      seconds: false,
      year: false,
    });
  });

  it.each([
    { name: "an instant", cells: [at("2026-12-02T10:14Z"), at("2026-12-02T10:14:07Z")] },
    {
      name: "a date and time without a zone",
      cells: [wall("2026-12-02T05:14"), wall("2026-12-02T05:14:07")],
    },
    { name: "a time of day", cells: [Temporal.PlainTime.from("05:14:07")] },
  ])("sets seconds to true when $name has a second other than 0", ({ cells }) => {
    expect(getTimeFormat(cells, zone).seconds).toBe(true);
  });

  it("sets seconds to false for an instant before 1970 on a whole minute", () => {
    expect(getTimeFormat([at("1969-12-31T23:59Z")], zone).seconds).toBe(false);
  });

  it.each([
    { name: "dates", cells: [date("2025-12-31"), date("2026-01-01")] },
    {
      name: "dates and times without a zone",
      cells: [wall("2026-01-01T00:00"), wall("2025-12-31T23:59")],
    },
    { name: "instants", cells: [at("2025-12-31T12:00Z"), at("2026-01-01T12:00Z")] },
  ])("sets year to true when $name fall in two years", ({ cells }) => {
    expect(getTimeFormat(cells, zone).year).toBe(true);
  });

  // Both instants are on Dec 31, 2025 in New York. In UTC, the later instant is in 2026.
  it("reads an instant's year in the zone", () => {
    expect(getTimeFormat([at("2025-12-31T12:00Z"), at("2026-01-01T03:00Z")], zone).year).toBe(
      false,
    );
  });

  it("sets seconds and year to false for a column without dates or times", () => {
    expect(getTimeFormat([1, "a", null, true], zone)).toEqual({ seconds: false, year: false });
  });
});

describe("formatWallTime", () => {
  it.each([
    ["02:00", "2:00 AM"],
    ["21:00", "9:00 PM"],
    ["02:00:30", "2:00:30 AM"],
  ])("writes %s as %s", (time, text) => {
    expect(formatWallTime(Temporal.PlainTime.from(time))).toBe(text);
  });
});

describe("in a British English browser", () => {
  beforeEach(() => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("en-GB");
  });

  it("shows a time on the 24-hour clock", () => {
    expect(formatInstant(at("2026-12-02T19:42Z"), "America/New_York")).toBe("14:42 EST");
    expect(formatWallTime(Temporal.PlainTime.from("02:00"))).toBe("02:00");
  });

  it("writes the day before the month", () => {
    expect(formatNightLabel(Temporal.PlainDate.from("2026-11-24"))).toBe("Tue 24 Nov → Wed 25 Nov");
  });
});

it("writes a number with German separators in a German browser", () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE");

  expect(formatMeasure(1234.5, { unit: "mL", decimals: 1 })).toBe("1.234,5 mL");
});

describe("formatTimeAgo", () => {
  const now = "2026-12-28T17:00:00Z";

  it.each([
    { name: "under a minute", instant: "2026-12-28T16:59:01Z", expected: "now" },
    { name: "an instant in the future", instant: "2026-12-28T19:00:00Z", expected: "now" },
    { name: "5 minutes", instant: "2026-12-28T16:55:00Z", expected: "5 minutes ago" },
    { name: "23 hours", instant: "2026-12-27T18:00:00Z", expected: "23 hours ago" },
    { name: "24 hours", instant: "2026-12-27T17:00:00Z", expected: "yesterday" },
    // 00:30 on Dec 27 in UTC is still Dec 26 in New York.
    {
      name: "an instant 2 calendar days earlier in the zone",
      instant: "2026-12-27T00:30:00Z",
      expected: "2 days ago",
    },
    { name: "1 month and 20 days", instant: "2026-11-08T17:00:00Z", expected: "1 month ago" },
    { name: "2 years and 6 months", instant: "2024-06-01T17:00:00Z", expected: "2 years ago" },
  ])("returns $expected for $name", ({ instant, expected }) => {
    expect(formatTimeAgo(at(instant), at(now), "America/New_York")).toBe(expected);
  });
});

it("adds the year to a day and time", () => {
  expect(formatDayTime(at("2026-12-28T03:04:05Z"), "America/New_York", true)).toBe(
    "Sun, Dec 27, 2026, 10:04:05 PM EST",
  );
});
