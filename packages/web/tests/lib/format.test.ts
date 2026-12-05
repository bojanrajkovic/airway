import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import {
  formatCell,
  formatDuration,
  formatInstant,
  formatMeasure,
  formatTimeRange,
  nightLabel,
  rangeLabel,
} from "../../src/lib/format.ts";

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
    repeated: ["01:30 EDT", "01:30 EST"],
    springForward: { from: "2026-03-08T05:00Z", to: "2026-03-08T09:00Z" },
    skippedHour: "02:",
    gapEdges: ["01:45 EST", "03:00 EDT"],
  },
  {
    zone: "Europe/London",
    fallBack: { first: "2026-10-25T00:30Z", second: "2026-10-25T01:30Z" },
    repeated: ["01:30 BST", "01:30 GMT"],
    springForward: { from: "2026-03-29T00:00Z", to: "2026-03-29T03:00Z" },
    skippedHour: "01:",
    gapEdges: ["00:45 GMT", "02:00 BST"],
  },
])(
  "formatInstant in $zone",
  ({ zone, fallBack, repeated, springForward, skippedHour, gapEdges }) => {
    it("formats the fall-back night's two 01:30s with different abbreviations", () => {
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

    it("writes midnight as 00:00", () => {
      const midnight = Temporal.PlainDate.from("2026-01-15").toZonedDateTime(zone).toInstant();

      expect(formatInstant(midnight, zone)).toMatch(/^00:00 /v);
    });
  },
);

describe("formatTimeRange", () => {
  const zone = "America/New_York";

  it("shows seconds and one abbreviation when both ends have the same abbreviation", () => {
    expect(formatTimeRange(at("2026-11-25T08:13:30Z"), at("2026-11-25T08:14:10Z"), zone)).toBe(
      "03:13:30 – 03:14:10 EST",
    );
  });

  it("shows each end's abbreviation across the fall-back change", () => {
    expect(formatTimeRange(at("2026-11-01T05:30:00Z"), at("2026-11-01T06:10:00Z"), zone)).toBe(
      "01:30:00 EDT – 01:10:00 EST",
    );
  });
});

describe("nightLabel", () => {
  it.each([
    ["2026-11-24", "Tue Nov 24 → Wed Nov 25"],
    ["2026-11-30", "Mon Nov 30 → Tue Dec 1"],
    ["2026-12-31", "Thu Dec 31 → Fri Jan 1"],
    ["2028-02-28", "Mon Feb 28 → Tue Feb 29"],
  ])("labels the night of %s as %s", (night, label) => {
    expect(nightLabel(Temporal.PlainDate.from(night))).toBe(label);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "0h 00m"],
    [7 * 3600 + 42 * 60, "7h 42m"],
    [7 * 3600 + 41 * 60 + 30, "7h 42m"],
    [59 * 60 + 29, "0h 59m"],
    [59 * 60 + 30, "1h 00m"],
    [26 * 3600 + 5 * 60, "26h 05m"],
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
});

describe("rangeLabel", () => {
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
      label: "Sep 3 – Dec 1, 2026 · 90 nights",
    },
    {
      step: SummaryStep.Week,
      from: "2026-09-03",
      buckets: 14,
      label: "Sep 3 – Dec 1, 2026 · 14 weeks",
    },
    {
      step: SummaryStep.Month,
      from: "2026-06-04",
      buckets: 7,
      label: "Jun 4 – Dec 1, 2026 · 7 months",
    },
  ])("labels a $step range inside one year", ({ step, from, buckets, label }) => {
    expect(rangeLabel(range(step, from, "2026-12-01"), buckets)).toBe(label);
  });

  it("writes both years for a range across two years", () => {
    expect(rangeLabel(range(SummaryStep.Week, "2026-12-01", "2027-01-31"), 10)).toBe(
      "Dec 1, 2026 – Jan 31, 2027 · 10 weeks",
    );
  });

  it("writes one date for a range of one night", () => {
    expect(rangeLabel(range(SummaryStep.Night, "2026-11-02", "2026-11-02"), 1)).toBe(
      "Nov 2, 2026 · 1 night",
    );
  });

  it.each([
    [SummaryStep.Week, "1 week"],
    [SummaryStep.Month, "1 month"],
  ])("writes a single %s bucket in the singular", (step, count) => {
    expect(rangeLabel(range(step, "2026-11-02", "2026-11-04"), 1)).toBe(
      `Nov 2 – Nov 4, 2026 · ${count}`,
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
    { cell: at("2026-12-02T10:14Z"), unit: undefined, text: "Dec 2, 05:14 EST" },
  ])("writes $cell as $text", ({ cell, unit, text }) => {
    expect(formatCell(cell, unit, zone)).toBe(text);
  });
});
