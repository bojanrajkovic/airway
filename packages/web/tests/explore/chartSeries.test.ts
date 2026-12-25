import type { QuerySpec } from "@airway/contract/query/spec";
import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { buildChartSeries, type ResultChart } from "../../src/explore/chartSeries.ts";
import { queryResult, querySpec, weeks, type GroupFill } from "../support/results.ts";

const ZONE = "America/New_York";
const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);
const ms = (iso: string): number => at(iso).epochMilliseconds;
const nights = { from: date("2030-01-01"), to: date("2030-01-03") };
const threeNights = [date("2030-01-01"), date("2030-01-02"), date("2030-01-03")];

/** Returns each line's points for one calculation, or an empty list for a calculation without lines. */
const lines = (calculation: ResultChart["calculations"][number] | undefined): unknown[] =>
  calculation?.kind === "lines" ? calculation.lines.map(({ data }) => data) : [];

/** Returns each line's filled indexes for one calculation, sorted. */
const filled = (calculation: ResultChart["calculations"][number] | undefined): number[][] =>
  calculation?.kind === "lines"
    ? calculation.lines.map(({ filled }) => [...filled].toSorted((a, b) => a - b))
    : [];

/** Returns a group with `count` events in every bucket. */
const group = (hour: number, count: number): GroupFill => ({
  breakdowns: [hour],
  totals: [count],
  values: () => [count],
});

/** Pivots a three-night result of `spec` with `groups`. */
const pivot = (spec: QuerySpec, groups: GroupFill[]): ResultChart | null =>
  buildChartSeries(queryResult(spec, { nights, groups, buckets: threeNights }), spec, ZONE);

const byNight = {
  v: 2,
  dataset: "events",
  nights: { from: "2030-01-01", to: "2030-01-03" },
  calculations: [{ op: "COUNT" }, { op: "AVG", column: "duration" }],
  breakdowns: ["hour_of_night"],
  granularity: "night",
};

describe("buildChartSeries", () => {
  it("returns null for a result without a step", () => {
    const spec = querySpec({ v: 2, dataset: "events", nights: { last: 3 } });

    expect(pivot(spec, [{ breakdowns: [], totals: [4], values: () => null }])).toBeNull();
  });

  it("returns every group's line in rank order and charts the first ten", () => {
    const spec = querySpec(byNight);
    const groups = Array.from({ length: 12 }, (_, index) => group(index, 12 - index));
    const result = queryResult(spec, { nights, groups, buckets: threeNights });
    // The server returns groups in rank order, so the test reverses them to check the sort.
    const chart = buildChartSeries({ ...result, groups: result.groups.toReversed() }, spec, ZONE);
    const first = chart?.calculations[0];

    expect(chart).toMatchObject({ charted: 10, total: 12 });
    expect(first?.kind === "lines" && first.lines.map(({ group: { rank } }) => rank)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
  });

  it("charts every group when there are fewer than ten", () => {
    expect(pivot(querySpec(byNight), [group(1, 3), group(2, 1)])).toMatchObject({
      charted: 2,
      total: 2,
    });
  });

  it("lists every week of the range, from the Monday before the first night", () => {
    const spec = querySpec({ ...byNight, granularity: "week" });
    // 2030-01-01 is a Tuesday, and 2030-01-14 is a Monday. Only the first week has rows.
    const result = queryResult(spec, {
      nights: { from: date("2030-01-01"), to: date("2030-01-14") },
      groups: [{ breakdowns: [1], totals: [2, 10], values: () => [2, 10] }],
      buckets: weeks(date("2030-01-01"), date("2030-01-01")),
    });
    const chart = buildChartSeries(result, spec, ZONE);

    expect(chart?.x).toEqual({
      kind: "night",
      step: SummaryStep.Week,
      buckets: [date("2029-12-31"), date("2030-01-07"), date("2030-01-14")],
    });
    // COUNT is 0 in a week without rows, and AVG is null there.
    expect(chart?.calculations.map(lines)).toEqual([[[2, 0, 0]], [[10, null, null]]]);
  });

  it("draws 0 for SUM and COUNT_DISTINCT in a night without rows, and a gap for P95", () => {
    const spec = querySpec({
      ...byNight,
      calculations: [
        { op: "SUM", column: "duration" },
        { op: "COUNT_DISTINCT", column: "session" },
        { op: "P95", column: "duration" },
      ],
    });
    const chart = pivot(spec, [
      {
        breakdowns: [1],
        totals: [18, 1, 8],
        values: (night) => (night.toString() === "2030-01-02" ? null : [9, 1, 8]),
      },
    ]);

    expect(chart?.calculations.map(lines)).toEqual([[[9, 0, 9]], [[1, 0, 1]], [[8, null, 8]]]);
    expect(chart?.calculations.map(filled)).toEqual([[[1]], [[1]], [[]]]);
  });

  it("excludes a returned 0 from the filled indexes", () => {
    const chart = pivot(querySpec(byNight), [
      { breakdowns: [1], totals: [0, null], values: () => [0, null] },
    ]);

    expect(chart?.calculations.map(lines)).toEqual([[[0, 0, 0]], [[null, null, null]]]);
    expect(chart?.calculations.map(filled)).toEqual([[[]], [[]]]);
  });

  it('sets kind "time" on a calculation that returns a time', () => {
    const spec = querySpec({
      ...byNight,
      calculations: [{ op: "COUNT" }, { op: "MAX", column: "ts" }],
    });

    expect(pivot(spec, [group(1, 2)])?.calculations[1]).toMatchObject({
      kind: "time",
      column: { label: "MAX(ts)" },
    });
  });

  it("runs a shorter step's time axis from noon to noon and breaks the line across empty buckets", () => {
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { from: "2030-01-01", to: "2030-01-01" },
      calculations: [{ op: "COUNT" }],
      granularity: "1h",
    });
    const result = queryResult(spec, {
      nights: { from: date("2030-01-01"), to: date("2030-01-01") },
      groups: [{ breakdowns: [], totals: [6], values: (_, index) => [index + 1] }],
      buckets: [at("2030-01-02T04:00Z"), at("2030-01-02T05:00Z"), at("2030-01-02T08:00Z")],
    });
    const chart = buildChartSeries(result, spec, ZONE);

    expect(chart?.x).toEqual({
      kind: "instant",
      from: at("2030-01-01T17:00Z"),
      to: at("2030-01-02T17:00Z"),
    });
    expect(chart?.calculations.map(lines)).toEqual([
      [
        [
          [ms("2030-01-02T04:00Z"), 1],
          [ms("2030-01-02T05:00Z"), 2],
          [ms("2030-01-02T06:00Z"), null],
          [ms("2030-01-02T08:00Z"), 3],
        ],
      ],
    ]);
  });
});
