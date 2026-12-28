import { SummaryStep } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import { expect, test } from "vitest";
import { groupNights } from "../../src/trends/buckets.ts";
import { NIGHTS_METRICS } from "../../src/trends/combine.ts";
import { toBuckets, toNightSummary } from "../../src/trends/summary-service.ts";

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

const VALUES = { ahi: 1.5, leak_p95: 0.25 };
const NO_PREVIOUS = {
  nights: 0,
  values: Object.fromEntries(NIGHTS_METRICS.map(({ name }) => [name, null])),
};
const EMPTY = { row: undefined, adjustments: [], strDay: undefined, previous: [] };
const summarize = (rows: Partial<Parameters<typeof toNightSummary>[0]>, time = "16:00") =>
  toNightSummary({ night: NIGHT, ...EMPTY, ...rows }, at(time), HOME);

test("last night is recorded once its detail files are imported, and its values are in display units", () => {
  expect(summarize({ row: { hasDetails: true, values: VALUES } })).toEqual({
    night: NIGHT,
    lastNight: NIGHT,
    previous: NO_PREVIOUS,
    status: "recorded",
    values: { ahi: 1.5, leak_p95: 15 },
    adjustments: [],
  });
});

test("without detail files, last night's status depends on STR.edf and the cutoff", () => {
  const summary = {
    night: NIGHT,
    lastNight: NIGHT,
    previous: NO_PREVIOUS,
  };

  expect(summarize({ strDay: { usage: 0 } })).toEqual({ ...summary, status: "unused" });
  expect(summarize({}, "14:59")).toEqual({ ...summary, status: "pending" });
  expect(summarize({ strDay: { usage: 300 } }, "15:00")).toEqual({
    ...summary,
    status: "missing",
    deadline: at("15:00"),
  });
});

test("a night with only the daily summary is recorded, unless it is last night", () => {
  const row = { hasDetails: false, values: VALUES };

  expect(summarize({ row }).status).toBe("missing");
  expect(summarize({ row, night: NIGHT.subtract({ days: 1 }) })).toMatchObject({
    lastNight: NIGHT,
    status: "recorded",
  });
});

test("an earlier night without figures is unused or none, even before the cutoff", () => {
  const night = NIGHT.subtract({ days: 1 });

  expect(summarize({ night, strDay: { usage: 0 } }, "09:00").status).toBe("unused");
  expect(summarize({ night }, "09:00").status).toBe("none");
});

test("the previous nights are combined like the nights in a week, in display units", () => {
  const previous = [
    { ahi: 1, usage: 100, leak_p95: 0.1 },
    { ahi: 4, usage: 200, leak_p95: 0.2 },
    { ahi: null, usage: 300, leak_p95: 0.6 },
  ].map((values) => ({ values }));

  expect(summarize({ previous }).previous).toMatchObject({
    nights: 3,
    values: { ahi: 3, usage: 200, leak_p95: 12 },
  });
});
