import { describe, expect, it } from "vitest";
import type { TimeAxis } from "../../src/charts/axes.ts";
import { SummaryStep } from "@airway/contract/api/summary";
import { createAxisTooltip, createCellTooltip } from "../../src/charts/tooltip.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const HOURS: TimeAxis = {
  kind: "hour",
  hours: [22, 23, 0, 1, 2, 3],
  step: SummaryStep.Night,
  buckets: [date("2026-11-23"), date("2026-11-24")],
};
const EVENTS = { unit: "events", decimals: 0 };
const ZONE = "America/New_York";

/** Returns the fields of the tooltip point that ECharts passes for the heatmap cell with `value`. */
const cell = (value: (string | number)[]) => ({ seriesIndex: 0, value });

describe("createCellTooltip", () => {
  it("shows the night, the hour, and the count", () => {
    const html = createCellTooltip(HOURS, [EVENTS], ZONE)(cell(["3", "2026-11-24", 2]));

    expect(html).toContain("Tue, Nov 24 → Wed, Nov 25");
    expect(html).toContain("3:00 AM");
    expect(html).toContain("2 events");
  });

  it("shows each date's year when the nights cover more than one calendar year", () => {
    const axis: TimeAxis = { ...HOURS, buckets: [date("2026-12-30"), date("2026-12-31")] };
    const html = createCellTooltip(axis, [EVENTS], ZONE)(cell(["3", "2026-12-31", 2]));

    expect(html).toContain("Thu, Dec 31, 2026 → Fri, Jan 1, 2027");
  });

  it("shows a week's dates and its mean per night", () => {
    const axis: TimeAxis = { ...HOURS, step: SummaryStep.Week, buckets: [date("2026-11-23")] };
    const mean = { unit: "per night", decimals: 1 };
    const html = createCellTooltip(axis, [mean], ZONE)(cell(["3", "2026-11-23", 4 / 3]));

    expect(html).toContain("Nov 23\u2009–\u200929");
    expect(html).toContain("1.3 per night");
  });

  it.for([
    [1 / 30, "&lt;0.1 per night"],
    [0, "0.0 per night"],
  ] as const)("shows a mean of %d as %s", ([mean, text]) => {
    const unit = { unit: "per night", decimals: 1 };
    const html = createCellTooltip(HOURS, [unit], ZONE)(cell(["3", "2026-11-24", mean]));

    expect(html).toContain(text);
  });

  it("escapes the unit", () => {
    const html = createCellTooltip(
      HOURS,
      [{ unit: "<img src=x>", decimals: 0 }],
      ZONE,
    )(cell(["3", "2026-11-24", 2]));

    expect(html).toContain("2 &lt;img src=x&gt;");
    expect(html).not.toContain("<img");
  });

  it("returns an empty string for a point that isn't a cell", () => {
    expect(createCellTooltip(HOURS, [EVENTS], ZONE)(cell([3]))).toBe("");
  });
});

describe("createAxisTooltip", () => {
  const NIGHTS: TimeAxis = {
    kind: "night",
    step: SummaryStep.Night,
    buckets: [date("2030-01-01"), date("2030-01-02")],
  };

  /** Returns the point of series `seriesIndex` on the second night, with `axisValue` set to that night. */
  const point = (seriesIndex: number, seriesName: string, value: number) => ({
    seriesIndex,
    seriesName,
    dataIndex: 1,
    value,
    axisValue: "2030-01-02",
  });

  it("skips a filled 0 and shows a returned 0", () => {
    const filled = { unit: EVENTS, filled: new Set([1]) };
    const tooltip = createAxisTooltip(
      NIGHTS,
      [filled, { unit: EVENTS }, { unit: EVENTS }],
      [],
      ZONE,
    );
    const html = tooltip([point(0, "Filled", 0), point(1, "Returned", 0), point(2, "Counted", 4)]);

    expect(html).not.toContain("Filled");
    expect(html).toContain("Returned");
    expect(html).toContain("4 events");
  });
});
