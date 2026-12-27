import { SummaryStep, type RangeSummary } from "@airway/contract/api/summary";
import { expect, test } from "vitest";
import { toSummaryTable } from "../../src/trends/summary-table.ts";

const start = Temporal.PlainDate.from("2030-01-07");
const SUMMARY: RangeSummary = {
  from: start,
  to: start.add({ days: 6 }),
  step: SummaryStep.Week,
  link: "https://airway.example.test/trends/week/2030-01-07/2030-01-13",
  buckets: [
    {
      start,
      nights: 7,
      usedNights: 6,
      summarizedNights: 5,
      detailedNights: 4,
      values: { ahi: 1.4, leak_p95: 12, usage: null },
      samplePercentiles: { leak: { p50: 3, p95: 18 }, mask_pressure: { p50: 8, p95: null } },
    },
  ],
};

test("returns a row per bucket with its counts and the chosen metrics, named with their units", () => {
  expect(toSummaryTable(SUMMARY, ["ahi", "leak_p95", "usage"])).toEqual({
    columns: [
      "start",
      "nights",
      "used_nights",
      "summarized_nights",
      "detailed_nights",
      "ahi",
      "leak_p95 (L/min)",
      "usage (min.)",
    ],
    rows: [[start, 7, 6, 5, 4, 1.4, 12, null]],
  });
});

test("reads a sample metric from the bucket's sample percentiles", () => {
  const { columns, rows } = toSummaryTable(SUMMARY, [
    "leak_samples_p95",
    "mask_pressure_samples_p95",
  ]);

  expect(columns.slice(5)).toEqual([
    "leak_samples_p95 (L/min)",
    "mask_pressure_samples_p95 (cmH₂O)",
  ]);
  expect(rows[0]?.slice(5)).toEqual([18, null]);
});

test("a night bucket has null for a sample metric", () => {
  const [bucket] = SUMMARY.buckets;
  const night = {
    ...SUMMARY,
    buckets: bucket === undefined ? [] : [{ ...bucket, samplePercentiles: null }],
  };

  expect(toSummaryTable(night, ["leak_samples_p50"]).rows[0]?.[5]).toBeNull();
});
