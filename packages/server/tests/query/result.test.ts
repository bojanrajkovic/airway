import { describe, expect, test } from "vitest";
import { classifyGroups, toSeriesRows } from "../../src/query/result.ts";

describe("toSeriesRows", () => {
  test("reads the rank, the bucket, and the values of each row", () => {
    const hour = Temporal.Instant.from("2026-01-15T07:00:00Z");
    const night = Temporal.PlainDate.from("2026-01-14");

    expect(
      toSeriesRows([
        [1, hour, 12, null],
        [2, night, 3, 9.5],
      ]),
    ).toEqual([
      { group: 1, bucket: hour, values: [12, null] },
      { group: 2, bucket: night, values: [3, 9.5] },
    ]);
  });
});

describe("classifyGroups", () => {
  const rows = [
    ["hypopnea", 2, 40, null],
    ["arousal", null, 12, 9.5],
    ["hypopnea", 3, 7, 4],
  ];

  test("splits each row into its breakdowns and totals, ranked in row order", () => {
    expect(classifyGroups(rows, { breakdowns: 2, limit: 3 })).toEqual({
      truncated: false,
      groups: [
        { rank: 1, breakdowns: ["hypopnea", 2], totals: [40, null] },
        { rank: 2, breakdowns: ["arousal", null], totals: [12, 9.5] },
        { rank: 3, breakdowns: ["hypopnea", 3], totals: [7, 4] },
      ],
    });
  });

  test("drops the row past the limit and marks the result truncated", () => {
    const { groups, truncated } = classifyGroups(rows, { breakdowns: 2, limit: 2 });

    expect(truncated).toBe(true);
    expect(groups.map(({ rank }) => rank)).toEqual([1, 2]);
  });

  test("returns one group with every cell as a total when the query has no breakdowns", () => {
    expect(classifyGroups([[40, 9.5]], { breakdowns: 0, limit: 100 })).toEqual({
      truncated: false,
      groups: [{ rank: 1, breakdowns: [], totals: [40, 9.5] }],
    });
  });

  test("returns an empty list of groups when a having removed the only group", () => {
    expect(classifyGroups([], { breakdowns: 0, limit: 100 })).toEqual({
      truncated: false,
      groups: [],
    });
  });
});
