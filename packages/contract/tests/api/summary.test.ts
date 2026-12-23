import { expect, test } from "vitest";
import {
  SAMPLE_METRICS,
  SummaryRange,
  SummaryStep,
  buildTrendsLink,
} from "../../src/api/summary.ts";

const from = Temporal.PlainDate.from("2030-01-01");
const range = (nights: number): unknown => ({
  from,
  to: from.add({ days: nights - 1 }),
  step: SummaryStep.Week,
});

test("accepts a range of 3,660 nights and rejects 3,661", () => {
  expect(SummaryRange.safeParse(range(3660)).success).toBe(true);
  expect(SummaryRange.safeParse(range(3661)).error?.issues[0]?.message).toBe(
    "a summary covers at most 3660 nights",
  );
});

test("rejects a range that ends before it starts", () => {
  expect(SummaryRange.safeParse(range(0)).success).toBe(false);
});

test("builds the trends path from the step and the two nights", () => {
  expect(buildTrendsLink(SummaryRange.parse(range(31)))).toBe("/trends/week/2030-01-01/2030-01-31");
});

test("lists the P50 and P95 metrics for leak and mask pressure", () => {
  expect(SAMPLE_METRICS.map(({ name }) => name)).toEqual([
    "leak_samples_p50",
    "leak_samples_p95",
    "mask_pressure_samples_p50",
    "mask_pressure_samples_p95",
  ]);
});
