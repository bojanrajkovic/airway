import type { QueryResult } from "@airway/contract/api/query";
import { Granularity } from "@airway/contract/registry/define";
import { describe, expect, test } from "vitest";
import { toSnapshotResult } from "../../src/findings/findings-service.ts";

const NIGHT = Temporal.PlainDate.from("2030-01-31");
const LEAK = { unit: "L/min", decimals: 1 };
const COLUMNS: QueryResult["columns"] = [
  { key: "b0", label: "mask_on", kind: "boolean" },
  { key: "c0", label: "P95(leak)", kind: "number", unit: LEAK },
];
const TOTALS: QueryResult = {
  columns: COLUMNS,
  nights: { from: NIGHT, to: NIGHT },
  groups: [
    { rank: 1, breakdowns: [true], totals: [4.25] },
    { rank: 2, breakdowns: [false], totals: [null] },
  ],
  totals: [],
  truncated: false,
};

const withSeries = (
  granularity: Granularity,
  bucket: Temporal.Instant | Temporal.PlainDate,
): QueryResult => ({
  ...TOTALS,
  series: { granularity, rows: [{ bucket, group: 1, values: [3.5] }] },
});

describe("toSnapshotResult", () => {
  test("stores each column's key, label, kind, and unit, with one row per group", () => {
    expect(toSnapshotResult(TOTALS)).toEqual({
      columns: COLUMNS,
      rows: [
        [true, 4.25],
        [false, null],
      ],
      truncated: false,
    });
  });

  test("adds a timestamp column for a step shorter than a night", () => {
    const bucket = Temporal.Instant.from("2030-02-01T03:00:00Z");

    expect(toSnapshotResult(withSeries(Granularity.OneHour, bucket))).toEqual({
      columns: [{ key: "bucket", label: "Time", kind: "timestamp" }, ...COLUMNS],
      rows: [["2030-02-01T03:00:00Z", true, 3.5]],
      truncated: false,
    });
  });

  test.each([
    [Granularity.Night, "Night"],
    [Granularity.Week, "Week"],
    [Granularity.Month, "Month"],
  ])("adds a date column named after a %s step", (granularity, label) => {
    expect(toSnapshotResult(withSeries(granularity, NIGHT))).toMatchObject({
      columns: [{ key: "bucket", label, kind: "date" }, ...COLUMNS],
      rows: [["2030-01-31", true, 3.5]],
    });
  });

  test("marks the snapshot as truncated when the query cut its result", () => {
    expect(toSnapshotResult({ ...TOTALS, truncated: true }).truncated).toBe(true);
  });
});
