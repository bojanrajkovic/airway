import { expect, test } from "vitest";
import { combine } from "../../src/trends/combine.ts";

test("weights a per-hour index by each night's usage", () => {
  // 6 events in 2 h and 8 events in 8 h are 14 events in 10 h.
  const { ahi } = combine([
    { ahi: 3, usage: 120 },
    { ahi: 1, usage: 480 },
  ]);

  expect(ahi).toBeCloseTo(1.4);
});

test("returns one night's own values", () => {
  const night = { ahi: 2.5, usage: 400, leak_p95: 0.2, leak_max: 0.6 };

  expect(combine([night])).toMatchObject(night);
});

test("leaves a night with no index or no usage out of the weighted average", () => {
  const { ahi } = combine([
    { ahi: 2, usage: 300 },
    { ahi: null, usage: 300 },
    { ahi: 9, usage: null },
  ]);

  expect(ahi).toBe(2);
});

test("takes the median of the nightly percentiles", () => {
  const rows = [0.4, 0.1, 0.3].map((leak_p95) => ({ leak_p95 }));

  expect(combine(rows)["leak_p95"]).toBe(0.3);
  // With an even count, the median is the mean of the two middle values.
  expect(combine([...rows, { leak_p95: 0.2 }])["leak_p95"]).toBeCloseTo(0.25);
});

test("takes the highest nightly maximum", () => {
  expect(combine([{ leak_max: 0.5 }, { leak_max: 0.9 }, { leak_max: null }])["leak_max"]).toBe(0.9);
});

test("averages durations and counts over the nights that have a value", () => {
  expect(combine([{ usage: 300 }, { usage: 500 }, { usage: null }])["usage"]).toBe(400);
});

test("returns null for every metric when there are no nights", () => {
  const values = combine([]);

  expect(Object.keys(values)).toContain("ahi");
  expect(Object.values(values).every((value) => value === null)).toBe(true);
});

test("returns null for a metric with no value on any night", () => {
  expect(combine([{ usage: 300 }])["ahi"]).toBeNull();
});
