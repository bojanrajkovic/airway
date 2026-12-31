import { SummaryStep, type RangeSummary, type SummaryRange } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { heatmapResult, type HourCount } from "../support/heatmap.ts";
import { rangeSummary } from "../support/summaries.ts";
import {
  buildHeatmapCells,
  describeHeatmap,
  getHeatmapRange,
  getHourRange,
  getRowRange,
} from "../../src/trends/heatmap.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const rangeOf = (step: SummaryStep, from: string, to: string): SummaryRange => ({
  step,
  from: date(from),
  to: date(to),
});
const NIGHTS = rangeOf(SummaryStep.Night, "2030-01-01", "2030-01-03");
// 2030-01-07 is a Monday.
const WEEKS = rangeOf(SummaryStep.Week, "2030-01-07", "2030-01-20");
const NO_VALUES = { values: {}, samplePercentiles: null };

/**
 * Returns the summary of `range`. `detailed` maps a bucket's first night to the number of nights in
 * the bucket that have detail files. In a bucket that `detailed` leaves out, every night has detail
 * files.
 */
function summaryOf(range: SummaryRange, detailed: Record<string, number> = {}): RangeSummary {
  const summary = rangeSummary(range, () => NO_VALUES);

  return {
    ...summary,
    buckets: summary.buckets.map((bucket) => ({
      ...bucket,
      detailedNights: detailed[bucket.start.toString()] ?? bucket.detailedNights,
    })),
  };
}

const grid = (
  range: SummaryRange,
  counts: HourCount[],
  detailed?: Record<string, number>,
): ReturnType<typeof buildHeatmapCells> =>
  buildHeatmapCells(heatmapResult(getHeatmapRange(range), counts), summaryOf(range, detailed));

/** Returns the values in the row that starts on `start`, in column order. */
const row = (cells: ReturnType<typeof buildHeatmapCells>["cells"], start: string): number[] =>
  cells.filter(([, cellStart]) => cellStart === start).map(([, , value]) => value);

describe("buildHeatmapCells", () => {
  it("has a row for every night in the range", () => {
    expect(grid(NIGHTS, []).rows.map(String)).toEqual(["2030-01-01", "2030-01-02", "2030-01-03"]);
  });

  it("orders the hours from 21:00 to 08:00 across midnight", () => {
    expect(grid(NIGHTS, []).hours).toEqual([21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("adds hours that have events outside 21:00 to 08:00", () => {
    const { hours } = grid(NIGHTS, [["2030-01-01", 19, 1]]);

    expect(hours).toEqual([19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("sets every count to 0 for an imported night with no events", () => {
    const { cells } = grid(NIGHTS, [["2030-01-01", 3, 2]]);

    expect(row(cells, "2030-01-02")).toEqual(Array.from({ length: 12 }, () => 0));
  });

  it("leaves a night without detail files blank", () => {
    const { cells } = grid(NIGHTS, [["2030-01-01", 3, 2]], { "2030-01-02": 0 });

    expect(row(cells, "2030-01-02")).toEqual([]);
  });

  it("puts each count in the cell of its night and hour", () => {
    expect(grid(NIGHTS, [["2030-01-03", 3, 9]]).cells).toContainEqual(["3", "2030-01-03", 9]);
  });

  it("divides a week's events by the number of nights that have detail files", () => {
    const { cells } = grid(WEEKS, [["2030-01-07", 3, 6]], { "2030-01-07": 3 });

    expect(cells).toContainEqual(["3", "2030-01-07", 2]);
  });

  it("leaves a week without detail files blank", () => {
    const { cells } = grid(WEEKS, [["2030-01-07", 3, 6]], { "2030-01-14": 0 });

    expect(row(cells, "2030-01-14")).toEqual([]);
  });

  it("sets every mean to 0 for a week that has detail files and no events", () => {
    const { cells } = grid(WEEKS, [["2030-01-07", 3, 6]]);

    expect(row(cells, "2030-01-14")).toEqual(Array.from({ length: 12 }, () => 0));
  });

  it("keeps the first week's events when the range starts partway through the week", () => {
    const { cells } = grid({ ...WEEKS, from: date("2030-01-10") }, [["2030-01-07", 3, 8]]);

    expect(cells).toContainEqual(["3", "2030-01-07", 2]);
  });

  it("returns 120 rows for ten years at the month step", () => {
    const { rows } = grid(rangeOf(SummaryStep.Month, "2021-01-01", "2030-12-31"), []);

    expect(rows).toHaveLength(120);
  });

  it("returns the latest 365 nights of a longer range at the night step", () => {
    const { rows } = grid(rangeOf(SummaryStep.Night, "2029-12-30", "2030-12-31"), []);

    expect(rows).toHaveLength(365);
    expect(rows[0]?.toString()).toBe("2030-01-01");
  });

  it("finds the hour with the most events over the range", () => {
    const { peak } = grid(NIGHTS, [
      ["2030-01-01", 2, 3],
      ["2030-01-02", 4, 2],
      ["2030-01-03", 4, 2],
    ]);

    expect(peak).toBe(4);
  });

  it("returns a null peak when the range has no events", () => {
    expect(grid(NIGHTS, []).peak).toBeNull();
  });
});

describe("describeHeatmap", () => {
  it("states the events, the range, and the peak hour", () => {
    expect(describeHeatmap("All AHI events", grid(NIGHTS, [["2030-01-01", 3, 2]]))).toBe(
      "All AHI events per hour of night, one row per night, Jan 1 to Jan 3. The peak hour is 3:00 AM. Nights without detail files are blank.",
    );
  });

  it("says when the range has no events", () => {
    expect(describeHeatmap("Hypopnea", grid(NIGHTS, []))).toBe(
      "Hypopnea per hour of night, one row per night, Jan 1 to Jan 3. No events. Nights without detail files are blank.",
    );
  });

  it("says that a week's row shows the mean per night", () => {
    expect(describeHeatmap("Hypopnea", grid(WEEKS, []))).toBe(
      "Hypopnea per hour of night, mean per night, one row per week, Jan 7 to Jan 20. No events. Weeks without detail files are blank.",
    );
  });

  it("adds the years when the range covers more than one calendar year", () => {
    const range = rangeOf(SummaryStep.Month, "2029-01-01", "2030-12-31");

    expect(describeHeatmap("Hypopnea", grid(range, []))).toContain("Jan 1, 2029 to Dec 31, 2030");
  });
});

describe("getHeatmapRange", () => {
  it("returns a range of 365 nights unchanged", () => {
    const range = rangeOf(SummaryStep.Night, "2030-01-01", "2030-12-31");

    expect(getHeatmapRange(range)).toEqual(range);
  });

  it("returns the latest 365 nights of a longer range at the night step", () => {
    expect(getHeatmapRange(rangeOf(SummaryStep.Night, "2029-12-31", "2030-12-31"))).toEqual(
      rangeOf(SummaryStep.Night, "2030-01-01", "2030-12-31"),
    );
  });

  it.for([SummaryStep.Week, SummaryStep.Month])(
    "returns a range of more than 365 nights unchanged at the %s step",
    (step) => {
      const range = rangeOf(step, "2021-01-01", "2030-12-31");

      expect(getHeatmapRange(range)).toEqual(range);
    },
  );
});

describe("getRowRange", () => {
  const PAGE = rangeOf(SummaryStep.Week, "2030-01-09", "2030-01-22");

  it("returns the nights of a whole week at the night step", () => {
    expect(getRowRange(date("2030-01-14"), PAGE)).toEqual(
      rangeOf(SummaryStep.Night, "2030-01-14", "2030-01-20"),
    );
  });

  it("leaves out the first week's nights that are before the page's range", () => {
    expect(getRowRange(date("2030-01-07"), PAGE)).toEqual(
      rangeOf(SummaryStep.Night, "2030-01-09", "2030-01-13"),
    );
  });

  it("leaves out the last week's nights that are after the page's range", () => {
    expect(getRowRange(date("2030-01-21"), PAGE)).toEqual(
      rangeOf(SummaryStep.Night, "2030-01-21", "2030-01-22"),
    );
  });

  it("returns the nights of a whole month", () => {
    const year = rangeOf(SummaryStep.Month, "2030-01-01", "2030-12-31");

    expect(getRowRange(date("2030-02-01"), year)).toEqual(
      rangeOf(SummaryStep.Night, "2030-02-01", "2030-02-28"),
    );
  });
});

describe("getHourRange", () => {
  // In 2030, New York's clocks spring forward on March 10 and fall back on November 3.
  it.for([
    ["an hour before midnight", "2030-01-01", 22, "2030-01-02T03:00:00Z", "2030-01-02T04:00:00Z"],
    [
      "the hour that ends at midnight",
      "2030-01-01",
      23,
      "2030-01-02T04:00:00Z",
      "2030-01-02T05:00:00Z",
    ],
    ["an hour after midnight", "2030-01-01", 3, "2030-01-02T08:00:00Z", "2030-01-02T09:00:00Z"],
    [
      "a two-hour range for the hour that clocks repeat",
      "2030-11-02",
      1,
      "2030-11-03T05:00:00Z",
      "2030-11-03T07:00:00Z",
    ],
    ["noon in winter", "2030-01-01", 12, "2030-01-01T17:00:00Z", "2030-01-01T18:00:00Z"],
    // The CPAP's clock stays on winter time, so a summer night runs from 13:00 to 13:00 home time.
    ["noon in summer", "2030-07-01", 12, "2030-07-02T16:00:00Z", "2030-07-02T17:00:00Z"],
    ["13:00 in summer", "2030-07-01", 13, "2030-07-01T17:00:00Z", "2030-07-01T18:00:00Z"],
    [
      "the hour before a skipped hour",
      "2030-03-09",
      1,
      "2030-03-10T06:00:00Z",
      "2030-03-10T07:00:00Z",
    ],
    [
      "the hour before the change, for a skipped hour",
      "2030-03-09",
      2,
      "2030-03-10T06:00:00Z",
      "2030-03-10T07:00:00Z",
    ],
  ] as const)("returns %s", ([, night, hour, from, to]) => {
    const range = getHourRange(date(night), hour, "America/New_York");

    expect(range.night.toString()).toBe(night);
    expect(range.from.toString()).toBe(from);
    expect(range.to.toString()).toBe(to);
  });
});
