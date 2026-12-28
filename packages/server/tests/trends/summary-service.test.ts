import { SummaryStep } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import { expect, test } from "vitest";
import { groupNights } from "../../src/trends/buckets.ts";
import { toBuckets, toLastNight } from "../../src/trends/summary-service.ts";

const date = (text: string): Temporal.PlainDate => Temporal.PlainDate.from(text);
const NONE = { nights: [], usedDays: [], stored: [], cut: [] };

test("a bucket with no rows has zero counts, null values, and null percentiles", () => {
  const range = { from: date("2030-01-07"), to: date("2030-01-13"), step: SummaryStep.Week };

  const [week] = toBuckets(groupNights(range), range.step, NONE);

  expect(week).toMatchObject({
    nights: 7,
    usedNights: 0,
    summarizedNights: 0,
    detailedNights: 0,
    samplePercentiles: { leak: { p50: null, p95: null }, mask_pressure: { p50: null, p95: null } },
  });
  expect(week?.values["ahi"]).toBeNull();
});

test("replaces a missing adjusted AHI with the machine's AHI in a week, and returns null at the night step", () => {
  const range = { from: date("2030-01-07"), to: date("2030-01-08") };
  const nights = [
    { ahi: 4, usage: 300, adjusted_ahi: 2, adjusted_usage: 300 },
    { ahi: 6, usage: 300, adjusted_ahi: null, adjusted_usage: null },
  ].map((values, i) => ({ night: range.from.add({ days: i }), hasDetails: true, values }));
  const read = (step: SummaryStep): unknown[] =>
    toBuckets(groupNights({ ...range, step }), step, { ...NONE, nights }).map(
      ({ values }) => values["adjusted_ahi"],
    );

  expect(read(SummaryStep.Week)).toEqual([4]);
  expect(read(SummaryStep.Night)).toEqual([2, null]);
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

const NIGHT = date("2030-01-15");
const HOME = { zone: "America/New_York", cutoff: Temporal.PlainTime.from("15:00") };
const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-16T${time}-05:00`);

test("an imported night is arrived, with its arrival time and display-unit values", () => {
  const arrived = { arrivedAt: at("07:30"), values: { ahi: 1.5, leak_p95: 0.25 }, adjustments: [] };

  expect(toLastNight({ night: NIGHT, arrived, strDay: undefined }, at("16:00"), HOME)).toEqual({
    night: NIGHT,
    status: "arrived",
    arrivedAt: arrived.arrivedAt,
    values: { ahi: 1.5, leak_p95: 15 },
    adjustments: [],
  });
});

test("a night without a nights row derives its status from STR.edf and the cutoff", () => {
  const status = (strDay: { usage: number } | undefined, time: string): string =>
    toLastNight({ night: NIGHT, arrived: undefined, strDay }, at(time), HOME).status;

  expect(status({ usage: 0 }, "16:00")).toBe("unused");
  expect(status(undefined, "14:59")).toBe("pending");
  expect(status({ usage: 300 }, "15:00")).toBe("missing");
});

test("a pending or missing night includes the cutoff on the next day as its deadline", () => {
  const summary = (strDay: { usage: number } | undefined, time: string): object =>
    toLastNight({ night: NIGHT, arrived: undefined, strDay }, at(time), HOME);

  expect(summary(undefined, "09:00")).toEqual({
    night: NIGHT,
    status: "pending",
    deadline: at("15:00"),
  });
  expect(summary(undefined, "18:00")).toMatchObject({ status: "missing", deadline: at("15:00") });
  expect(summary({ usage: 0 }, "18:00")).toEqual({ night: NIGHT, status: "unused" });
});
