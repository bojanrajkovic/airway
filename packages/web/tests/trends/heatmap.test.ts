import type { QueryResult } from "@airway/contract/api/query";
import { EventType } from "@airway/contract/derived/values";
import { heatmapSpec } from "@airway/contract/query/heatmap";
import { parseExploreQuery } from "@airway/contract/query/link";
import { describe, expect, it } from "vitest";
import { heatmapResult, type HourCount } from "../support/heatmap.ts";
import {
  heatmapCells,
  heatmapDescription,
  heatmapHref,
  heatmapRange,
} from "../../src/trends/heatmap.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const FROM = date("2030-01-01");
const TO = date("2030-01-03");
const NIGHTS = [FROM, date("2030-01-02"), TO];

const result = (counts: HourCount[]): QueryResult => heatmapResult({ from: FROM, to: TO }, counts);

/** Returns the counts in `night`'s row, in column order. */
const row = (cells: ReturnType<typeof heatmapCells>["cells"], night: string): number[] =>
  cells.filter(([, cellNight]) => cellNight === night).map(([, , count]) => count);

describe("heatmapCells", () => {
  it("has a row for every night in the range", () => {
    expect(heatmapCells(result([]), NIGHTS).nights).toEqual(NIGHTS);
  });

  it("orders the hours from 21:00 to 08:00 across midnight", () => {
    expect(heatmapCells(result([]), NIGHTS).hours).toEqual([21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("adds hours that have events outside 21:00 to 08:00", () => {
    const { hours } = heatmapCells(result([["2030-01-01", 19, 1]]), NIGHTS);

    expect(hours).toEqual([19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("sets every count to 0 for an imported night with no events", () => {
    const { cells } = heatmapCells(result([["2030-01-01", 3, 2]]), NIGHTS);

    expect(row(cells, "2030-01-02")).toEqual(Array.from({ length: 12 }, () => 0));
  });

  it("leaves a night that wasn't imported empty", () => {
    const { cells } = heatmapCells(result([["2030-01-01", 3, 2]]), [FROM, TO]);

    expect(row(cells, "2030-01-02")).toEqual([]);
  });

  it("puts each count in the cell of its night and hour", () => {
    const { cells } = heatmapCells(result([["2030-01-03", 3, 2]]), NIGHTS);

    expect(cells).toContainEqual(["3", "2030-01-03", 2, 2]);
  });

  it("puts counts of 4 or more in the top bucket", () => {
    const { cells } = heatmapCells(
      result([
        ["2030-01-01", 1, 3],
        ["2030-01-01", 2, 4],
        ["2030-01-01", 3, 9],
      ]),
      NIGHTS,
    );

    expect(cells).toContainEqual(["1", "2030-01-01", 3, 3]);
    expect(cells).toContainEqual(["2", "2030-01-01", 4, 4]);
    expect(cells).toContainEqual(["3", "2030-01-01", 9, 4]);
  });

  it("finds the hour with the most events over the range", () => {
    const { peak } = heatmapCells(
      result([
        ["2030-01-01", 2, 3],
        ["2030-01-02", 4, 2],
        ["2030-01-03", 4, 2],
      ]),
      NIGHTS,
    );

    expect(peak).toBe(4);
  });

  it("returns a null peak when the range has no events", () => {
    expect(heatmapCells(result([]), NIGHTS).peak).toBeNull();
  });
});

describe("heatmapDescription", () => {
  it("states the events, the range, and the peak hour", () => {
    const grid = heatmapCells(result([["2030-01-01", 3, 2]]), NIGHTS);

    expect(heatmapDescription("All AHI events", grid)).toBe(
      "All AHI events per hour of night, one row per night, Jan 1 to Jan 3. The peak hour is 03:00. Nights with no data are blank.",
    );
  });

  it("says when the range has no events", () => {
    expect(heatmapDescription("Hypopnea", heatmapCells(result([]), NIGHTS))).toBe(
      "Hypopnea per hour of night, one row per night, Jan 1 to Jan 3. No events. Nights with no data are blank.",
    );
  });
});

describe("heatmapHref", () => {
  it("links to the explorer with the heatmap's spec", () => {
    const range = { from: FROM, to: TO };
    const q = new URL(
      heatmapHref(EventType.CentralApnea, range),
      "http://airway.test",
    ).searchParams.get("q");

    expect(parseExploreQuery(q ?? "")._unsafeUnwrap()).toEqual(
      heatmapSpec(EventType.CentralApnea, range),
    );
  });
});

describe("heatmapRange", () => {
  it("returns a range of 365 nights unchanged", () => {
    const range = { from: date("2030-01-01"), to: date("2030-12-31") };

    expect(heatmapRange(range)).toEqual(range);
  });

  it("returns the latest 365 nights of a longer range", () => {
    const capped = heatmapRange({ from: date("2029-12-31"), to: date("2030-12-31") });

    expect(capped).toEqual({ from: date("2030-01-01"), to: date("2030-12-31") });
    expect(capped.from.until(capped.to).days + 1).toBe(365);
  });
});
