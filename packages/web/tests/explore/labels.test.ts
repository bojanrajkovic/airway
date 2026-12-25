import type { QueryResult, ResultColumn } from "@airway/contract/api/query";
import { Comparison } from "@airway/contract/registry/define";
import { listFilters } from "@airway/contract/query/condition";
import { CalculationOp, SortOrder, type Filter, type QuerySpec } from "@airway/contract/query/spec";
import { describe, expect, it } from "vitest";
import {
  formatBucketLabel,
  formatCalculationChip,
  formatFilterLabel,
  formatGroupLabel,
  formatHavingLabel,
  formatNightsLabel,
  formatOrderLabel,
  formatRank,
  formatRemovedMessage,
  toShownColumns,
  summarizeSpec,
  formatTruncatedMessage,
} from "../../src/explore/labels.ts";
import { eventsByHour, queryResult, querySpec } from "../support/results.ts";

const ZONE = "America/New_York";
const type: ResultColumn = { key: "b0", label: "type", kind: "enum" };
const hour: ResultColumn = { key: "b1", label: "hour_of_night", kind: "integer" };
const source: ResultColumn = { key: "b0", label: "source", kind: "enum" };

describe("formatGroupLabel", () => {
  it("writes an event type as its name and joins the breakdown values", () => {
    const group = { rank: 1, breakdowns: ["central_apnea", 3], totals: [] };

    expect(formatGroupLabel(group, [type, hour], ZONE)).toBe("Central apnea · 3");
  });

  it("writes an event source as its name, and an empty value as (empty)", () => {
    const group = { rank: 1, breakdowns: ["airway_candidate", null], totals: [] };

    expect(formatGroupLabel(group, [source, hour], ZONE)).toBe("Airway candidate · (empty)");
  });

  it("writes a value that has no name unchanged", () => {
    const group = { rank: 1, breakdowns: ["new_value"], totals: [] };

    expect(formatGroupLabel(group, [source], ZONE)).toBe("new_value");
  });

  it("labels the one group of a query without breakdowns", () => {
    expect(formatGroupLabel({ rank: 1, breakdowns: [], totals: [4] }, [], ZONE)).toBe("All rows");
  });
});

describe("formatNightsLabel", () => {
  const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

  it.each([
    { from: "2026-09-04", to: "2026-12-02", text: "Sep 4\u2009–\u2009Dec 2, 2026 · 90 nights" },
    {
      from: "2026-12-20",
      to: "2027-01-02",
      text: "Dec 20, 2026\u2009–\u2009Jan 2, 2027 · 14 nights",
    },
    { from: "2026-12-02", to: "2026-12-02", text: "Dec 2, 2026 · 1 night" },
  ])("writes $from to $to as $text", ({ from, to, text }) => {
    expect(formatNightsLabel({ from: date(from), to: date(to) })).toBe(text);
  });
});

describe("formatBucketLabel", () => {
  const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

  /**
   * Returns an empty result for an events query that covers the nights `from` to `to` with a step
   * of `granularity`.
   */
  const result = (from: string, to: string, granularity?: string): QueryResult => {
    const spec = querySpec({ v: 2, dataset: "events", nights: { from, to }, granularity });

    return queryResult(spec, { nights: { from: date(from), to: date(to) }, groups: [] });
  };

  it("writes a night bucket as the night's two dates", () => {
    const week = result("2026-11-23", "2026-11-29", "night");

    expect(formatBucketLabel(date("2026-11-24"), week, ZONE)).toBe("Tue, Nov 24 → Wed, Nov 25");
  });

  it("adds the year to a night bucket when the nights cover more than one calendar year", () => {
    const week = result("2026-12-28", "2027-01-03", "night");

    expect(formatBucketLabel(date("2026-12-30"), week, ZONE)).toBe(
      "Wed, Dec 30, 2026 → Thu, Dec 31, 2026",
    );
  });

  it("adds the year to an hour bucket when the nights cover more than one calendar year", () => {
    const nights = result("2026-12-30", "2027-01-01", "1h");
    const bucket = Temporal.Instant.from("2026-12-31T08:00:00Z");

    expect(formatBucketLabel(bucket, nights, ZONE)).toBe("Dec 31, 2026, 3:00 AM");
  });

  it("writes the result's nights for a selection without a bucket", () => {
    expect(formatBucketLabel(null, result("2026-12-02", "2026-12-02"), ZONE)).toBe(
      "Dec 2, 2026 · 1 night",
    );
  });
});

describe("formatTruncatedMessage", () => {
  const { spec, result } = eventsByHour();

  it("says how many groups the table and charts show when the result has as many groups as the limit", () => {
    expect(formatTruncatedMessage(result, { ...spec, limit: 12 })).toMatch(
      /^The table and charts show only the first 12 groups/v,
    );
  });

  it("says the charts are missing points when the result has fewer groups than the limit", () => {
    expect(formatTruncatedMessage(result, spec)).toMatch(
      /^This query returned more than 10,000 rows/v,
    );
  });
});

describe("toShownColumns", () => {
  const spec = querySpec({
    v: 2,
    dataset: "nights",
    nights: { last: 30 },
    calculations: [
      { op: "AVG", column: "hypopneas" },
      { op: "SUM", column: "hypopneas" },
      { op: "AVG", column: "ahi" },
    ],
  });
  const events = { unit: "events", decimals: 0 };
  const columns: ResultColumn[] = [
    { key: "b0", label: "night", kind: "date" },
    { key: "c0", label: "AVG(hypopneas)", kind: "number", unit: events },
    { key: "c1", label: "SUM(hypopneas)", kind: "number", unit: events },
    { key: "c2", label: "AVG(ahi)", kind: "number", unit: { unit: "", decimals: 2 } },
  ];

  it("gives a mean of whole numbers one decimal and leaves every other column as it is", () => {
    expect(toShownColumns(columns, spec).map(({ unit }) => unit?.decimals)).toEqual([
      undefined,
      1,
      0,
      2,
    ]);
  });
});

describe("formatFilterLabel", () => {
  const events = querySpec({ v: 2, dataset: "events", nights: { last: 30 } });
  const nights = querySpec({ v: 2, dataset: "nights", nights: { last: 30 } });
  const samples = querySpec({ v: 2, dataset: "samples", nights: { last: 1 } });
  const filterOf = (spec: QuerySpec, filter: unknown): Filter => {
    const [first] = listFilters(querySpec({ ...spec, where: filter }).where);

    if (first === undefined) {
      throw new Error("the spec has no filter");
    }

    return first;
  };

  it.each([
    { spec: events, filter: { column: "duration", op: ">=", value: 10 }, text: "duration ≥ 10 s" },
    { spec: samples, filter: { column: "leak", op: ">", value: 24 }, text: "leak > 24 L/min" },
    {
      spec: events,
      filter: { column: "hour_of_night", op: "in", value: [2, 3, 4] },
      text: "hour_of_night in 2, 3, 4",
    },
    {
      spec: events,
      filter: { column: "type", op: "!=", value: "obstructive_apnea" },
      text: "type ≠ Obstructive apnea",
    },
    {
      spec: events,
      filter: { column: "type", op: "not-in", value: ["arousal", "other"] },
      text: "type not in Arousal, Other",
    },
    {
      spec: events,
      filter: { column: "outside_mask_on", op: "=", value: true },
      text: "outside_mask_on = true",
    },
    {
      spec: nights,
      filter: { column: "night", op: "<=", value: "2026-12-01" },
      text: "night ≤ Dec 1, 2026",
    },
    {
      spec: events,
      filter: { column: "ts", op: "<", value: "2026-12-02T02:00:00-05:00" },
      text: "ts < Wed, Dec 2, 2:00:00 AM EST",
    },
    { spec: nights, filter: { column: "ahi", op: "exists" }, text: "ahi exists" },
    {
      spec: nights,
      filter: { column: "ahi", op: "does-not-exist" },
      text: "ahi does not exist",
    },
  ])("writes $filter as $text", ({ spec, filter, text }) => {
    expect(formatFilterLabel(spec, filterOf(spec, filter), ZONE)).toBe(text);
  });
});

describe("summarizeSpec", () => {
  it("writes the calculations, the dataset, the breakdowns, the last n nights, and the step", () => {
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 90 },
      calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
      breakdowns: ["type"],
      granularity: "week",
    });

    expect(summarizeSpec(spec, ZONE)).toBe(
      "COUNT, P95(duration) of events by type, last 90 nights, by week",
    );
  });

  it("joins several breakdowns and writes one night as last night", () => {
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 1 },
      calculations: [{ op: "COUNT" }],
      breakdowns: ["type", "hour_of_night"],
      granularity: "5m",
    });

    expect(summarizeSpec(spec, ZONE)).toBe(
      "COUNT of events by type, hour_of_night, last night, by 5 minutes",
    );
  });

  it("writes a fixed range as its dates, and omits the breakdowns, filters, and step when the query has none", () => {
    const spec = querySpec({
      v: 2,
      dataset: "nights",
      nights: { from: "2026-12-20", to: "2027-01-02" },
      calculations: [{ op: "AVG", column: "ahi" }],
    });

    expect(summarizeSpec(spec, ZONE)).toBe(
      "AVG(ahi) of nights, Dec 20, 2026\u2009–\u2009Jan 2, 2027",
    );
  });

  const DURATION = { column: "duration", op: ">=", value: 10 };
  const HYPOPNEA = { column: "type", op: "=", value: "hypopnea" };
  const filtered = {
    v: 2,
    dataset: "events",
    nights: { last: 30 },
    where: { and: [DURATION, HYPOPNEA] },
    granularity: "auto",
  };

  it("joins the filters with and, and writes the auto step", () => {
    expect(summarizeSpec(querySpec(filtered), ZONE)).toBe(
      "COUNT of events where duration ≥ 10 s and type = Hypopnea, last 30 nights, auto step",
    );
  });

  it("writes each inner group in brackets", () => {
    const hour = { column: "hour_of_night", op: "<", value: 4 };
    const where = { and: [HYPOPNEA, { or: [DURATION, { and: [hour, DURATION] }] }] };

    expect(summarizeSpec(querySpec({ ...filtered, where }), ZONE)).toBe(
      "COUNT of events where type = Hypopnea and (duration ≥ 10 s or (hour_of_night < 4 and duration ≥ 10 s)), last 30 nights, auto step",
    );
  });

  it("writes the havings after the filters and joins them with and", () => {
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 90 },
      calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
      where: { column: "duration", op: ">=", value: 10 },
      breakdowns: ["type"],
      havings: [
        { calculate_op: "COUNT", op: ">", value: 5 },
        { calculate_op: "P95", column: "duration", op: "<", value: 60 },
      ],
      granularity: "week",
    });

    expect(summarizeSpec(spec, ZONE)).toBe(
      "COUNT, P95(duration) of events by type where duration ≥ 10 s having COUNT > 5 and P95(duration) < 60 s, last 90 nights, by week",
    );
  });
});

describe("formatHavingLabel", () => {
  const labelOf = (dataset: string, calculation: unknown, having: object): string => {
    const spec = querySpec({
      v: 2,
      dataset,
      nights: { last: 1 },
      calculations: [calculation],
      havings: [having],
    });
    const [first] = spec.havings;

    if (first === undefined) {
      throw new Error("the spec has no having");
    }

    return formatHavingLabel(spec, first, ZONE);
  };

  it.each([
    {
      dataset: "events",
      calculation: { op: "COUNT" },
      having: { calculate_op: "COUNT", op: ">", value: 5 },
      text: "COUNT > 5",
    },
    {
      dataset: "samples",
      calculation: { op: "AVG", column: "leak" },
      having: { calculate_op: "AVG", column: "leak", op: ">=", value: 24 },
      text: "AVG(leak) ≥ 24 L/min",
    },
    {
      dataset: "events",
      calculation: { op: "COUNT_DISTINCT", column: "duration" },
      having: { calculate_op: "COUNT_DISTINCT", column: "duration", op: "!=", value: 3 },
      text: "COUNT_DISTINCT(duration) ≠ 3",
    },
    {
      dataset: "events",
      calculation: { op: "MAX", column: "night" },
      having: { calculate_op: "MAX", column: "night", op: "<=", value: "2026-12-01" },
      text: "MAX(night) ≤ Dec 1, 2026",
    },
    {
      dataset: "events",
      calculation: { op: "MAX", column: "ts" },
      having: { calculate_op: "MAX", column: "ts", op: "<", value: "2026-12-02T02:00:00-05:00" },
      text: "MAX(ts) < Wed, Dec 2, 2:00:00 AM EST",
    },
  ])("writes $having as $text", ({ dataset, calculation, having, text }) => {
    expect(labelOf(dataset, calculation, having)).toBe(text);
  });
});

describe("formatCalculationChip", () => {
  const events = querySpec({ v: 2, dataset: "events", nights: { last: 30 } });
  const samples = querySpec({ v: 2, dataset: "samples", nights: { last: 1 } });
  const nights = querySpec({ v: 2, dataset: "nights", nights: { last: 30 } });

  it("adds the unit of a metric column's values", () => {
    expect(formatCalculationChip(events, { op: CalculationOp.P95, column: "duration" })).toBe(
      "P95(duration) · s",
    );
  });

  it("writes the unit that the explorer shows for a column stored in L/s", () => {
    expect(formatCalculationChip(samples, { op: CalculationOp.Avg, column: "leak" })).toBe(
      "AVG(leak) · L/min",
    );
  });

  it("writes only the label for COUNT, COUNT_DISTINCT, and a column without a unit", () => {
    expect(formatCalculationChip(events, { op: CalculationOp.Count })).toBe("COUNT");
    expect(
      formatCalculationChip(events, { op: CalculationOp.CountDistinct, column: "duration" }),
    ).toBe("COUNT_DISTINCT(duration)");
    expect(formatCalculationChip(events, { op: CalculationOp.Max, column: "night" })).toBe(
      "MAX(night)",
    );
    expect(formatCalculationChip(nights, { op: CalculationOp.Avg, column: "ahi" })).toBe(
      "AVG(ahi)",
    );
  });
});

describe("formatOrderLabel", () => {
  it("writes the calculation or the breakdown, then the direction", () => {
    expect(
      formatOrderLabel({ op: CalculationOp.P95, column: "duration", order: SortOrder.Descending }),
    ).toBe("P95(duration), descending");
    expect(formatOrderLabel({ column: "type", order: SortOrder.Ascending })).toBe(
      "type, ascending",
    );
  });
});

describe("formatRank", () => {
  const byType = {
    v: 2,
    dataset: "events",
    nights: { last: 30 },
    calculations: [{ op: "P95", column: "duration" }, { op: "COUNT" }],
    breakdowns: ["type"],
  };

  it("names the first calculation for a query with breakdowns and without orders", () => {
    expect(formatRank(querySpec(byType))).toBe("Groups rank by P95(duration), descending");
  });

  it("returns null for a query with an order, and for a query without breakdowns", () => {
    expect(formatRank(querySpec({ ...byType, orders: [{ column: "type" }] }))).toBeNull();
    expect(formatRank(querySpec({ ...byType, breakdowns: [] }))).toBeNull();
  });
});

describe("formatRemovedMessage", () => {
  it("lists each removed clause", () => {
    const message = formatRemovedMessage([
      { kind: "calculation", calculation: { op: CalculationOp.P95, column: "leak" } },
      { kind: "filter", filter: { column: "type", op: Comparison.Equal, value: "hypopnea" } },
      { kind: "breakdown", column: "type" },
      { kind: "order", order: { column: "type", order: SortOrder.Ascending } },
      {
        kind: "having",
        having: {
          calculate_op: CalculationOp.P95,
          column: "leak",
          op: Comparison.GreaterThan,
          value: 1,
        },
      },
    ]);

    expect(message).toBe(
      "Removed unsupported clauses: P95(leak), filter on type, breakdown by type, order by type, having on P95(leak).",
    );
  });

  it("writes one removed clause in the singular", () => {
    expect(formatRemovedMessage([{ kind: "breakdown", column: "type" }])).toBe(
      "Removed an unsupported clause: breakdown by type.",
    );
  });
});
