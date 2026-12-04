import { SummaryStep } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import { expect, test } from "vitest";
import { groupNights } from "../../src/trends/buckets.ts";
import { toBuckets } from "../../src/trends/summary-service.ts";

const date = (text: string): Temporal.PlainDate => Temporal.PlainDate.from(text);
const NONE = { nights: [], usedDays: [], stored: [], cut: [] };

test("a bucket with no rows has zero counts, null values, and null percentiles", () => {
  const range = { from: date("2030-01-07"), to: date("2030-01-13"), step: SummaryStep.Week };

  const [week] = toBuckets(groupNights(range), range.step, NONE);

  expect(week).toMatchObject({
    nights: 7,
    usedNights: 0,
    summarizedNights: 0,
    samplePercentiles: { leak: { p50: null, p95: null }, mask_pressure: { p50: null, p95: null } },
  });
  expect(week?.values["ahi"]).toBeNull();
});

test("a cut bucket ignores the stored percentiles of its whole week", () => {
  const range = { from: date("2030-01-08"), to: date("2030-01-09"), step: SummaryStep.Week };
  const row = { start: date("2030-01-07"), signal: PercentileSignal.Leak, p50: 0.1 };

  const [week] = toBuckets(groupNights(range), range.step, {
    ...NONE,
    stored: [{ ...row, p95: 0.5 }],
    cut: [{ ...row, p95: 0.25 }],
  });

  // 0.25 L/s is 15 L/min.
  expect(week?.samplePercentiles?.leak.p95).toBe(15);
});
