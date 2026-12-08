import { describe, expect, it } from "vitest";
import type { TimeAxis } from "../../src/charts/axes.ts";
import { cellTooltip, type CellPoint } from "../../src/charts/tooltip.ts";

const HOURS: TimeAxis = { kind: "hour", hours: [22, 23, 0, 1, 2, 3] };
const EVENTS = { unit: "events", decimals: 0 };
const ZONE = "America/New_York";

/** Returns the fields of the tooltip point that ECharts passes for the heatmap cell with `value`. */
const cell = (value: (string | number)[]): CellPoint => ({ seriesIndex: 0, value });

describe("cellTooltip", () => {
  it("shows the night, the hour, and the count", () => {
    const html = cellTooltip(HOURS, [EVENTS], ZONE)(cell(["3", "2026-11-24", 2]));

    expect(html).toContain("Tue, Nov 24 → Wed, Nov 25");
    expect(html).toContain("3:00 AM");
    expect(html).toContain("2 events");
  });

  it("escapes the unit", () => {
    const html = cellTooltip(
      HOURS,
      [{ unit: "<img src=x>", decimals: 0 }],
      ZONE,
    )(cell(["3", "2026-11-24", 2]));

    expect(html).toContain("2 &lt;img src=x&gt;");
    expect(html).not.toContain("<img");
  });

  it("returns an empty string for a point that isn't a cell", () => {
    expect(cellTooltip(HOURS, [EVENTS], ZONE)(cell([3]))).toBe("");
  });
});
