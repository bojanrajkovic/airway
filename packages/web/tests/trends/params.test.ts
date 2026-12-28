import { SummaryStep } from "@airway/contract/api/summary";
import { EventType } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import {
  getDefaultRange,
  getRangeAroundNight,
  getRangeWith,
  parseTrendsParams,
  TrendsSearch,
} from "../../src/trends/params.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

describe("parseTrendsParams", () => {
  it("parses a step and two dates", () => {
    const range = parseTrendsParams({ step: "week", from: "2030-01-01", to: "2030-01-31" });

    expect(range.data).toEqual({
      step: SummaryStep.Week,
      from: date("2030-01-01"),
      to: date("2030-01-31"),
    });
  });

  it("accepts a range of one night", () => {
    const range = parseTrendsParams({ step: "night", from: "2030-01-01", to: "2030-01-01" });

    expect(range.success).toBe(true);
  });

  it.each([
    { case: "an unknown step", params: { step: "day", from: "2030-01-01", to: "2030-01-31" } },
    { case: "a `from` that isn't a date", params: { step: "week", from: "jan", to: "2030-01-31" } },
    {
      case: "a `to` that isn't a date",
      params: { step: "week", from: "2030-01-01", to: "2030-02-30" },
    },
    { case: "`from` after `to`", params: { step: "week", from: "2030-02-01", to: "2030-01-31" } },
    {
      case: "a range of 3,661 nights",
      params: { step: "month", from: "2030-01-01", to: "2040-01-09" },
    },
  ])("rejects $case", ({ params }) => {
    expect(parseTrendsParams(params).success).toBe(false);
  });

  it("accepts a range of 3,660 nights", () => {
    const range = parseTrendsParams({ step: "month", from: "2030-01-01", to: "2040-01-08" });

    expect(range.success).toBe(true);
  });
});

describe("getRangeAroundNight", () => {
  const LAST = date("2030-01-15");

  it.each([
    ["2030-01-05", "2030-01-02", "2030-01-08"],
    ["2030-01-12", "2030-01-09", "2030-01-15"],
    ["2030-01-14", "2030-01-09", "2030-01-15"],
    ["2030-01-15", "2030-01-09", "2030-01-15"],
    // The night is after the last imported night, so the range ends on the night.
    ["2030-01-20", "2030-01-14", "2030-01-20"],
  ])("returns the seven nights around %s, from %s to %s", (night, from, to) => {
    expect(getRangeAroundNight(date(night), LAST)).toEqual({
      step: SummaryStep.Night,
      from: date(from),
      to: date(to),
    });
  });
});

describe("getRangeWith", () => {
  const RANGE = { step: SummaryStep.Week, from: date("2030-01-01"), to: date("2030-01-15") };

  it.each(["2030-01-01", "2030-01-08", "2030-01-15"])("keeps a range that includes %s", (night) => {
    expect(getRangeWith(date(night), RANGE, RANGE.to)).toBe(RANGE);
  });

  it.each(["2029-12-31", "2030-01-16"])(
    "returns the seven nights around %s when the range doesn't include it",
    (night) => {
      const last = date("2030-02-01");

      expect(getRangeWith(date(night), RANGE, last)).toEqual(
        getRangeAroundNight(date(night), last),
      );
    },
  );

  it("keeps a range that ends on the last imported night when last night isn't imported yet", () => {
    expect(getRangeWith(date("2030-01-16"), RANGE, RANGE.to)).toBe(RANGE);
  });
});

describe("getDefaultRange", () => {
  it("returns a weekly range over the 90 nights that end on the last imported night", () => {
    const range = getDefaultRange(date("2030-03-01"));

    expect(range).toEqual({
      step: SummaryStep.Week,
      from: date("2029-12-02"),
      to: date("2030-03-01"),
    });
    expect(range.from.until(range.to).days + 1).toBe(90);
  });
});

describe("TrendsSearch", () => {
  it("reads the event type from `events`", () => {
    expect(TrendsSearch.parse({ events: "hypopnea" })).toEqual({ events: EventType.Hypopnea });
  });

  it.each([
    { case: "no events", search: {} },
    { case: "an unknown event type", search: { events: "sneeze" } },
    { case: "an event type that doesn't count toward the AHI", search: { events: "arousal" } },
  ])("reads $case as all AHI events", ({ search }) => {
    expect(TrendsSearch.parse(search)).toEqual({ events: "all" });
  });
});
