import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import type { TimeAxis } from "../../src/charts/axes.ts";
import { pickPoint, getSeriesPoints } from "../../src/charts/pick.ts";

const NIGHTS: TimeAxis = {
  kind: "night",
  step: SummaryStep.Week,
  buckets: ["2026-11-16", "2026-11-23", "2026-11-30"].map((night) =>
    Temporal.PlainDate.from(night),
  ),
};
const ms = (iso: string): number => Temporal.Instant.from(iso).epochMilliseconds;
const INSTANTS: TimeAxis = {
  kind: "instant",
  from: Temporal.Instant.from("2026-11-24T17:00Z"),
  to: Temporal.Instant.from("2026-11-25T17:00Z"),
};

describe("getSeriesPoints", () => {
  it("pairs each value on a night axis with its bucket's index and leaves out nulls", () => {
    expect(getSeriesPoints([{ type: "line", data: [4, null, 7] }], NIGHTS)).toEqual([
      [
        [0, 4],
        [2, 7],
      ],
    ]);
  });

  it("keeps the time of each point on an instant axis and leaves out nulls", () => {
    const data = [
      [ms("2026-11-25T04:00Z"), 3],
      [ms("2026-11-25T04:15Z"), null],
    ];

    expect(getSeriesPoints([{ type: "line", data }], INSTANTS)).toEqual([
      [[ms("2026-11-25T04:00Z"), 3]],
    ]);
  });

  it("returns no points for a heatmap", () => {
    expect(getSeriesPoints([{ type: "heatmap", data: [["3", "2026-11-24", 2]] }], NIGHTS)).toEqual([
      [],
    ]);
  });
});

describe("pickPoint", () => {
  const points = (axis: TimeAxis, data: unknown[][]): [number, number][][] =>
    getSeriesPoints(
      data.map((values) => ({ type: "line" as const, data: values })),
      axis,
    );

  it("picks the bucket under the pointer and the series nearest to it on a night axis", () => {
    const lines = points(NIGHTS, [
      [10, 20, 30],
      [5, 12, 2],
    ]);

    expect(pickPoint(NIGHTS, lines, [1.3, 14])).toEqual({ x: "2026-11-23", seriesIndex: 1 });
    expect(pickPoint(NIGHTS, lines, [1.3, 17])).toEqual({ x: "2026-11-23", seriesIndex: 0 });
  });

  it("picks the nearest bucket that has a value when the bucket under the pointer is empty", () => {
    const lines = points(NIGHTS, [[10, null, 30]]);

    expect(pickPoint(NIGHTS, lines, [0.6, 0])).toEqual({ x: "2026-11-16", seriesIndex: 0 });
  });

  it("picks the nearest point's time on an instant axis", () => {
    const lines = points(INSTANTS, [
      [
        [ms("2026-11-25T04:00Z"), 3],
        [ms("2026-11-25T04:15Z"), 5],
      ],
    ]);

    expect(pickPoint(INSTANTS, lines, [ms("2026-11-25T04:10Z"), 0])).toEqual({
      x: ms("2026-11-25T04:15Z"),
      seriesIndex: 0,
    });
  });

  it("returns null when no series has a value", () => {
    expect(pickPoint(NIGHTS, points(NIGHTS, [[null, null, null]]), [1, 0])).toBeNull();
  });
});
