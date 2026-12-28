import type { QueryResult } from "@airway/contract/api/query";
import { Granularity } from "@airway/contract/registry/define";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cutRows, toTable } from "../../src/query/agent-table.ts";

const nights = {
  from: Temporal.PlainDate.from("2030-01-30"),
  to: Temporal.PlainDate.from("2030-01-31"),
};
const columns: QueryResult["columns"] = [
  { key: "b0", label: "type", kind: "enum" },
  { key: "c0", label: "COUNT", kind: "integer" },
  { key: "c1", label: "AVG(duration)", kind: "number", unit: { unit: "s", decimals: 1 } },
];

describe("toTable", () => {
  it("returns one row per group for a result without a series, and names each metric's unit", () => {
    const table = toTable({
      columns,
      nights,
      groups: [
        { rank: 1, breakdowns: ["hypopnea"], totals: [7, null] },
        { rank: 2, breakdowns: ["obstructive"], totals: [3, 14.5] },
      ],
      totals: [],
      truncated: false,
    });

    expect(table).toEqual({
      columns: ["type", "COUNT", "AVG(duration) (s)"],
      rows: [
        ["hypopnea", 7, null],
        ["obstructive", 3, 14.5],
      ],
    });
  });

  it("returns only the label for a metric whose unit is empty, such as an hourly index", () => {
    const table = toTable({
      columns: [{ key: "c0", label: "AVG(ahi)", kind: "number", unit: { unit: "", decimals: 1 } }],
      nights,
      groups: [{ rank: 1, breakdowns: [], totals: [1.4] }],
      totals: [],
      truncated: false,
    });

    expect(table.columns).toEqual(["AVG(ahi)"]);
  });

  it("returns one row per group and bucket for a series, with the group's breakdowns", () => {
    const table = toTable({
      columns,
      nights,
      groups: [
        { rank: 1, breakdowns: ["hypopnea"], totals: [7, null] },
        { rank: 2, breakdowns: ["obstructive"], totals: [3, 14.5] },
      ],
      series: {
        granularity: Granularity.Night,
        rows: [
          { group: 1, bucket: nights.from, values: [4, null] },
          { group: 1, bucket: nights.to, values: [3, null] },
          { group: 2, bucket: nights.to, values: [3, 14.5] },
        ],
      },
      totals: [],
      truncated: false,
    });

    expect(table).toEqual({
      columns: ["bucket", "type", "COUNT", "AVG(duration) (s)"],
      rows: [
        [nights.from, "hypopnea", 4, null],
        [nights.to, "hypopnea", 3, null],
        [nights.to, "obstructive", 3, 14.5],
      ],
    });
  });

  it("returns one value per column in every row, for any number of groups and buckets", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.nat({ max: 5 }), { maxLength: 8 }),
        fc.boolean(),
        (buckets, hasSeries) => {
          const groups = buckets.map((_count, index) => ({
            rank: index + 1,
            breakdowns: [`g${String(index)}`],
            totals: [index, index / 2],
          }));
          const rows = buckets.flatMap((count, index) =>
            Array.from({ length: count }, () => ({
              group: index + 1,
              bucket: nights.from,
              values: [1, 0.5],
            })),
          );
          const table = toTable({
            columns,
            nights,
            groups,
            ...(hasSeries ? { series: { granularity: Granularity.Night, rows } } : {}),
            totals: [],
            truncated: false,
          });

          expect(table.rows).toHaveLength(hasSeries ? rows.length : groups.length);
          expect(table.rows.filter((row) => row.length !== table.columns.length)).toEqual([]);
        },
      ),
    );
  });
});

describe("cutRows", () => {
  const rows = [
    [nights.from, 1],
    [Temporal.Instant.from("2030-01-31T05:00:00Z"), 2],
    [null, 3],
  ];

  it("prints dates and instants as ISO text and keeps every row that fits", () => {
    expect(cutRows(rows, 1000)).toEqual({
      rows: [
        ["2030-01-30", 1],
        ["2030-01-31T05:00:00Z", 2],
        [null, 3],
      ],
      truncated: false,
    });
  });

  it("drops the rows past the budget and marks the result truncated", () => {
    // The first row is 16 characters, and the second needs a comma and 26 more.
    expect(cutRows(rows, 42)).toEqual({ rows: [["2030-01-30", 1]], truncated: true });
    expect(cutRows(rows, 43).rows).toHaveLength(2);
  });
});
