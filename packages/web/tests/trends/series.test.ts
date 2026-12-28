import { SummaryStep } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import { Combine } from "@airway/contract/registry/define";
import { describe, expect, it } from "vitest";
import {
  getBucketValues,
  getCombineLabel,
  formatDifference,
  formatMeasureText,
  buildNightAxis,
  getNightsUnit,
  buildPercentileLines,
  describeTile,
} from "../../src/trends/series.ts";
import type { Marker } from "../../src/charts/markers.ts";
import { nightsMetric, rangeSummary, therapyFill } from "../support/summaries.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const metric = nightsMetric;

describe("getBucketValues", () => {
  it("returns null for a bucket without summarized nights and 0 for a zero value", () => {
    const summary = rangeSummary(
      { step: SummaryStep.Night, from: date("2030-01-01"), to: date("2030-01-03") },
      (_, index) => ({ values: { ahi: index === 0 ? 0 : 2.5 }, samplePercentiles: null }),
    );
    // The middle bucket has a value, and its `summarizedNights` is 0.
    const buckets = summary.buckets.map((bucket, index) =>
      index === 1 ? { ...bucket, summarizedNights: 0 } : bucket,
    );

    expect(
      getBucketValues({ ...summary, buckets }, (bucket) => bucket.values["ahi"] ?? null),
    ).toEqual([0, null, 2.5]);
  });
});

describe("formatDifference", () => {
  const LEAK = { unit: "L/min", decimals: 1 };
  const MINUTES = { unit: "min", decimals: 1 };

  it.each([
    [2.4, 2.9, "−0.5"],
    [14.2, 12.6, "+1.6"],
    // The unrounded values differ by 2.38, but the page shows 10.9 and 13.2, which differ by 2.3.
    [10.86, 13.24, "−2.3"],
    [2.44, 2.36, "0.0"],
  ])("formats the difference between %d and %d as %s", (value, typical, text) => {
    expect(formatDifference(value, typical, LEAK)).toBe(text);
  });

  it.each([
    [432, 467, "−35m"],
    [432.4, 431.6, "0m"],
    [525, 460, "+1h 5m"],
  ])("formats the difference between %d and %d minutes as %s", (value, typical, text) => {
    expect(formatDifference(value, typical, MINUTES)).toBe(text);
  });

  it("returns null when either value is null", () => {
    expect(formatDifference(null, 1, LEAK)).toBeNull();
    expect(formatDifference(1, null, LEAK)).toBeNull();
  });
});

describe("buildNightAxis", () => {
  it("has one category per night across both clock changes", () => {
    const summary = rangeSummary(
      { step: SummaryStep.Night, from: date("2030-03-01"), to: date("2030-11-30") },
      () => null,
    );
    const axis = buildNightAxis(summary, []);

    expect(axis.kind === "night" && axis.buckets).toHaveLength(275);
    expect(axis).toMatchObject({ step: SummaryStep.Night, markers: [] });
    expect(axis.kind === "night" && axis.buckets.map(String).slice(8, 11)).toEqual([
      "2030-03-09",
      "2030-03-10",
      "2030-03-11",
    ]);
    expect(axis.kind === "night" && axis.buckets.map(String).slice(246, 249)).toEqual([
      "2030-11-02",
      "2030-11-03",
      "2030-11-04",
    ]);
  });

  it("has one category per week, starting on each week's Monday", () => {
    const summary = rangeSummary(
      { step: SummaryStep.Week, from: date("2030-03-06"), to: date("2030-11-06") },
      () => null,
    );
    const axis = buildNightAxis(summary, []);

    expect(axis.kind === "night" && axis.buckets.map(String).at(0)).toBe("2030-03-04");
    expect(axis.kind === "night" && axis.buckets.map(String).at(-1)).toBe("2030-11-04");
    expect(axis.kind === "night" && axis.buckets).toHaveLength(36);
  });
});

describe("combine labels", () => {
  it.each(valuesOf(Combine))("has a label for %s", (combine) => {
    expect(getCombineLabel({ combine }, SummaryStep.Week)).toBeTruthy();
  });

  it("labels a week of AHI and leaves the night step unlabeled", () => {
    expect(getCombineLabel(metric("ahi"), SummaryStep.Week)).toBe("events ÷ hours");
    expect(getCombineLabel(metric("ahi"), SummaryStep.Night)).toBeNull();
  });
});

describe("formatMeasureText", () => {
  it.each([
    { name: "usage", value: 432, text: "7h 12m" },
    { name: "longest_stretch", value: 271.4, text: "4h 31m" },
    { name: "ahi", value: 2.44, text: "2.4" },
    { name: "leak_p95", value: 14.2, text: "14.2 L/min" },
    { name: "mask_pressure_p95", value: 10.8, text: "10.80 cmH₂O" },
  ])("formats $name in its display unit as $text", ({ name, value, text }) => {
    expect(formatMeasureText(value, getNightsUnit(metric(name), SummaryStep.Week))).toBe(text);
  });

  it("writes a night's count as a whole number without a unit", () => {
    expect(formatMeasureText(2, getNightsUnit(metric("sessions"), SummaryStep.Night))).toBe("2");
  });

  it.each([SummaryStep.Week, SummaryStep.Month])(
    "writes a %s's mean of a count with one decimal",
    (step) => {
      expect(formatMeasureText(1.57, getNightsUnit(metric("sessions"), step))).toBe("1.6");
    },
  );

  it("returns an en dash for null", () => {
    expect(formatMeasureText(null, getNightsUnit(metric("ahi"), SummaryStep.Week))).toBe("–");
  });
});

describe("describeTile", () => {
  it("counts the note and settings-change markers and skips a kind with zero markers", () => {
    const summary = rangeSummary(
      { step: SummaryStep.Night, from: date("2030-09-02"), to: date("2030-09-03") },
      () => null,
    );
    const marker = (kind: Marker["kind"]): Marker => ({
      kind,
      night: date("2030-09-02"),
      label: "x",
    });

    expect(
      describeTile("AHI", summary, [1.5, 2.5], { format: String, markers: [marker("note")] }),
    ).toBe("AHI by night, Sep 2 to Sep 3. Latest 2.5. Low 1.5, high 2.5. 1 note.");
    expect(
      describeTile("AHI", summary, [null, null], {
        format: String,
        markers: [marker("note"), marker("note"), marker("settings")],
      }),
    ).toBe("AHI by night, Sep 2 to Sep 3. No data. 2 notes, 1 settings change.");
  });

  it("summarizes the range, the latest value, the minimum, and the maximum", () => {
    const summary = rangeSummary(
      { step: SummaryStep.Week, from: date("2030-09-02"), to: date("2030-09-29") },
      () => null,
    );

    expect(
      describeTile("AHI", summary, [2.1, null, 3.4, 2.4], {
        format: (value) => formatMeasureText(value, getNightsUnit(metric("ahi"), SummaryStep.Week)),
        markers: [],
      }),
    ).toBe("AHI by week, Sep 2 to Sep 29. Latest 2.4. Low 2.1, high 3.4.");
  });

  it("says when the latest bucket or the whole range has no data", () => {
    const summary = rangeSummary(
      { step: SummaryStep.Night, from: date("2030-09-02"), to: date("2030-09-03") },
      () => null,
    );

    expect(describeTile("AHI", summary, [1.5, null], { format: String, markers: [] })).toBe(
      "AHI by night, Sep 2 to Sep 3. The latest night has no data. Low 1.5, high 1.5.",
    );
    expect(describeTile("AHI", summary, [null, null], { format: String, markers: [] })).toBe(
      "AHI by night, Sep 2 to Sep 3. No data.",
    );
  });
});

describe("buildPercentileLines", () => {
  it.each([
    { step: SummaryStep.Night, from: "2030-09-02", to: "2030-09-29", count: 1 },
    { step: SummaryStep.Week, from: "2030-09-02", to: "2030-09-29", count: 2 },
    { step: SummaryStep.Month, from: "2030-06-01", to: "2030-09-30", count: 2 },
  ])("returns $count line(s) at the $step step", ({ step, from, to, count }) => {
    const summary = rangeSummary({ step, from: date(from), to: date(to) }, therapyFill(step));
    const { machine, samples } = buildPercentileLines(
      summary,
      metric("leak_p95"),
      PercentileSignal.Leak,
    );

    expect([machine, samples].filter((line) => line !== null)).toHaveLength(count);
    expect(machine).toEqual(summary.buckets.map(({ values }) => values["leak_p95"]));
  });

  it("reads each bucket's sample P95 into the dashed line", () => {
    const range = { step: SummaryStep.Week, from: date("2030-09-02"), to: date("2030-09-15") };
    const summary = rangeSummary(range, () => ({
      values: { mask_pressure_p95: 10.2 },
      samplePercentiles: {
        leak: { p50: 8, p95: 15 },
        mask_pressure: { p50: 9.1, p95: 10.9 },
      },
    }));

    expect(
      buildPercentileLines(summary, metric("mask_pressure_p95"), PercentileSignal.MaskPressure),
    ).toEqual({ machine: [10.2, 10.2], samples: [10.9, 10.9] });
  });
});
