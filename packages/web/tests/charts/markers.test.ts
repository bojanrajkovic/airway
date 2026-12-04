import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { bucketStart, markerBuckets, type Marker } from "../../src/charts/markers.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

describe("bucketStart", () => {
  it.each([
    [SummaryStep.Night, "2026-11-25", "2026-11-25"],
    [SummaryStep.Week, "2026-11-23", "2026-11-23"],
    [SummaryStep.Week, "2026-11-29", "2026-11-23"],
    [SummaryStep.Month, "2026-11-01", "2026-11-01"],
    [SummaryStep.Month, "2026-11-30", "2026-11-01"],
  ])("puts a %s step's night %s in the bucket that starts on %s", (step, night, start) => {
    expect(bucketStart(date(night), step).toString()).toBe(start);
  });
});

describe("markerBuckets", () => {
  const note = (night: string, label: string): Marker => ({
    kind: "note",
    night: date(night),
    label,
  });
  const settings = (night: string, label: string): Marker => ({
    kind: "settings",
    night: date(night),
    label,
  });

  it("groups markers by the bucket that contains their night, in axis order", () => {
    const buckets = ["2026-11-16", "2026-11-23", "2026-11-30"].map(date);
    const markers = [
      note("2026-11-28", "Sam swapped the mask cushion"),
      settings("2026-11-17", "EPR 3 → 2"),
      settings("2026-11-23", "Ramp off"),
    ];

    expect(markerBuckets(markers, SummaryStep.Week, buckets)).toEqual([
      { bucket: date("2026-11-16"), markers: [markers[1]] },
      { bucket: date("2026-11-23"), markers: [markers[2], markers[0]] },
    ]);
  });

  it("leaves out markers whose bucket isn't on the axis", () => {
    const buckets = ["2026-10-01", "2026-11-01"].map(date);

    expect(markerBuckets([note("2026-12-02", "Alex")], SummaryStep.Month, buckets)).toEqual([]);
  });
});
