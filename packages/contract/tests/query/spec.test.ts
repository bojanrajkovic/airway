import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { spec, specInput } from "../../src/query/arbitrary.ts";
import { granularityOf, parseSpec, type SpecIssue } from "../../src/query/spec.ts";
import { Granularity } from "../../src/registry/define.ts";
import { nights as nightsDataset } from "../../src/registry/nights.ts";
import { samples } from "../../src/registry/samples.ts";

const events = { v: 1, dataset: "events", nights: { last: 7 } };

/** Returns the issues that `parseSpec` finds in `input`, or an empty list for a valid spec. */
function issuesOf(input: unknown): SpecIssue[] {
  const parsed = parseSpec(input);

  return parsed.kind === "rejected" ? parsed.issues : [];
}

describe("parseSpec", () => {
  it("fills in every default", () => {
    expect(parseSpec(events)).toEqual({
      kind: "parsed",
      spec: {
        ...events,
        calculations: [{ op: "COUNT" }],
        filters: [],
        filter_combination: "AND",
        breakdowns: [],
        orders: [],
        havings: [],
        limit: 100,
      },
    });
  });

  it("accepts every clause, with orders and havings that name the query's own parts", () => {
    const written = {
      ...events,
      nights: { from: "2031-03-01", to: "2031-03-31" },
      calculations: [
        { op: "P95", column: "duration" },
        { op: "MAX", column: "ts" },
        { op: "COUNT_DISTINCT", column: "night" },
      ],
      filters: [
        { column: "type", op: "in", value: ["hypopnea", "arousal"] },
        { column: "ts", op: ">", value: "2031-03-02T02:00:00-04:00" },
        { column: "duration", op: "exists" },
        { column: "outside_mask_on", op: "=", value: false },
      ],
      filter_combination: "OR",
      breakdowns: ["hour_of_night", "type"],
      orders: [
        { op: "P95", column: "duration" },
        { column: "type", order: "ascending" },
      ],
      havings: [
        { calculate_op: "P95", column: "duration", op: ">", value: 12.5 },
        { calculate_op: "MAX", column: "ts", op: "<", value: "2031-03-20T00:00:00Z" },
      ],
      limit: 1000,
      granularity: "1h",
    };

    expect(parseSpec(written)).toEqual({
      kind: "parsed",
      spec: {
        ...written,
        orders: [
          { op: "P95", column: "duration", order: "descending" },
          { column: "type", order: "ascending" },
        ],
      },
    });
  });

  it.for([
    {
      mistake: "an eleventh calculation",
      input: {
        ...events,
        calculations: [
          "P001",
          "P01",
          "P05",
          "P10",
          "P20",
          "P25",
          "P50",
          "P75",
          "P80",
          "P90",
          "P95",
        ].map((op) => ({ op, column: "duration" })),
      },
      path: "calculations",
      says: "<=10",
    },
    {
      mistake: "a calculation written twice",
      input: { ...events, calculations: [{ op: "COUNT" }, { op: "COUNT" }] },
      path: "calculations[1]",
      says: "COUNT is already in calculations",
    },
    {
      mistake: "an op that doesn't exist",
      input: { ...events, calculations: [{ op: "MEDIAN", column: "duration" }] },
      path: "calculations[0].op",
      says: "'P50'",
    },
    {
      mistake: "an average of a dimension",
      input: { ...events, calculations: [{ op: "AVG", column: "session" }] },
      path: "calculations[0].column",
      says: "duration",
    },
    {
      mistake: "the largest value of an enum",
      input: { ...events, calculations: [{ op: "MAX", column: "type" }] },
      path: "calculations[0].column",
      says: '"ts"',
    },
    {
      mistake: "> on an enum",
      input: { ...events, filters: [{ column: "type", op: ">", value: "hypopnea" }] },
      path: "filters[0].op",
      says: "'not-in'",
    },
    {
      mistake: "a value the enum doesn't have",
      input: { ...events, filters: [{ column: "type", op: "=", value: "sneeze" }] },
      path: "filters[0].value",
      says: '"obstructive_apnea"',
    },
    {
      mistake: "a column the dataset doesn't have",
      input: { ...events, filters: [{ column: "leak", op: ">", value: 1 }] },
      path: "filters[0].column",
      says: "'hour_of_night'",
    },
    {
      mistake: "a list on a metric",
      input: { ...events, filters: [{ column: "duration", op: "in", value: [10] }] },
      path: "filters[0].op",
      says: "'>='",
    },
    {
      mistake: "a list of 51 values",
      input: {
        ...events,
        filters: [{ column: "session", op: "in", value: Array.from({ length: 51 }, (_, n) => n) }],
      },
      path: "filters[0].value",
      says: "<=50",
    },
    {
      mistake: "a value on a null check",
      input: { ...events, filters: [{ column: "duration", op: "exists", value: 1 }] },
      path: "filters[0]",
      says: '"value"',
    },
    {
      mistake: "a time with no offset",
      input: { ...events, filters: [{ column: "ts", op: ">", value: "2031-03-02T02:00:00" }] },
      path: "filters[0].value",
      says: "offset",
    },
    {
      mistake: "a time finer than a nanosecond",
      input: {
        ...events,
        filters: [{ column: "ts", op: ">", value: "2031-03-02T02:00:00.1234567891Z" }],
      },
      path: "filters[0].value",
      says: "offset",
    },
    {
      mistake: "a breakdown by a metric",
      input: { ...events, breakdowns: ["duration"] },
      path: "breakdowns[0]",
      says: '"hour_of_night"',
    },
    {
      mistake: "a fourth breakdown",
      input: { ...events, breakdowns: ["night", "session", "type", "source"] },
      path: "breakdowns",
      says: "<=3",
    },
    {
      mistake: "an order on a calculation the query doesn't have",
      input: { ...events, orders: [{ op: "P95", column: "duration" }] },
      path: "orders[0]",
      says: "COUNT",
    },
    {
      mistake: "an order on a column that isn't a breakdown",
      input: { ...events, breakdowns: ["type"], orders: [{ column: "session" }] },
      path: "orders[0]",
      says: "COUNT, type",
    },
    {
      mistake: "an order written twice, even in opposite directions",
      input: {
        ...events,
        breakdowns: ["type"],
        orders: [{ column: "type" }, { column: "type", order: "ascending" }],
      },
      path: "orders[1]",
      says: "type is already in orders",
    },
    {
      mistake: "nights as text",
      input: { ...events, nights: { last: "7" } },
      path: "nights",
      says: '{"last": 1 to 3660} or {"from", "to"}',
    },
    {
      mistake: "nights written both ways",
      input: { ...events, nights: { last: 7, from: "2031-03-01", to: "2031-03-02" } },
      path: "nights",
      says: '{"last": 1 to 3660} or {"from", "to"}',
    },
    {
      mistake: "a having on a calculation the query doesn't have",
      input: {
        ...events,
        havings: [{ calculate_op: "AVG", column: "duration", op: ">", value: 1 }],
      },
      path: "havings[0]",
      says: "COUNT",
    },
    {
      mistake: "a having that compares a count with text",
      input: { ...events, havings: [{ calculate_op: "COUNT", op: ">", value: "2031-03-02" }] },
      path: "havings[0].value",
      says: "COUNT compares with a number",
    },
    {
      mistake: "2s buckets on nights",
      input: { v: 1, dataset: "nights", nights: { last: 7 }, granularity: "2s" },
      path: "granularity",
      says: '"night"|"week"|"month"|"auto"',
    },
    {
      mistake: "30s buckets over 30 nights",
      input: { ...events, nights: { last: 30 }, granularity: "30s" },
      path: "granularity",
      says: "30s covers at most 7 nights, and this range has 30. A range this long allows 5m, 15m, 1h, night, week, month, or auto",
    },
    {
      mistake: "2s buckets over two dates",
      input: {
        ...events,
        nights: { from: "2031-03-01", to: "2031-03-02" },
        granularity: "2s",
      },
      path: "granularity",
      says: "2s covers at most 1 night, and this range has 2",
    },
    {
      mistake: "a date range longer than ten years",
      input: { ...events, nights: { from: "2020-01-01", to: "2031-01-01" } },
      path: "nights.to",
      says: "at most 3660 nights",
    },
    {
      mistake: "a limit over 1,000",
      input: { ...events, limit: 1001 },
      path: "limit",
      says: "<=1000",
    },
    {
      mistake: "a range that ends before it starts",
      input: { ...events, nights: { from: "2031-03-02", to: "2031-03-01" } },
      path: "nights.to",
      says: "before from",
    },
    { mistake: "version 2", input: { ...events, v: 2 }, path: "v", says: "expected 1" },
    {
      mistake: "a dataset that doesn't exist",
      input: { ...events, dataset: "naps" },
      path: "dataset",
      says: "'breaths'",
    },
    {
      mistake: "a range with malformed dates",
      input: { ...events, nights: { from: "yesterday", to: "today" } },
      path: "nights",
      says: "two dates such as 2026-06-01",
    },
    {
      mistake: "a misspelled clause",
      input: { ...events, filter: [] },
      path: "",
      says: '"filter"',
    },
  ])("rejects $mistake, naming the path and what's allowed", ({ input, path, says }) => {
    const [issue] = issuesOf(input);

    expect(issue?.path).toBe(path);
    expect(issue?.message).toContain(says);
  });

  it.for([
    { dataset: "events", column: "ts" },
    { dataset: "sessions", column: "ended_at" },
    { dataset: "nights", column: "arrived_at" },
  ])(
    "rejects a breakdown by the timestamp column $column and says to set granularity",
    ({ dataset, column }) => {
      const [issue] = issuesOf({ ...events, dataset, breakdowns: [column] });

      expect(issue?.path).toBe("breakdowns[0]");
      expect(issue?.message).toContain(`${column} is a timestamp column`);
      expect(issue?.message).toContain("granularity");
    },
  );

  it("accepts a breakdown by the date column night", () => {
    expect(parseSpec({ ...events, breakdowns: ["night"] }).kind).toBe("parsed");
  });

  it.for([
    { granularity: "2s", nights: { last: 1 } },
    { granularity: "2s", nights: { from: "2031-03-01", to: "2031-03-01" } },
    { granularity: "30s", nights: { last: 7 } },
    { granularity: "1h", nights: { from: "2031-01-01", to: "2032-01-01" } },
    { granularity: "month", nights: { last: 3660 } },
    { granularity: "auto", nights: { last: 3660 } },
  ])("accepts $granularity buckets over the longest range they cover", (range) => {
    expect(parseSpec({ ...events, ...range }).kind).toBe("parsed");
  });

  it("accepts every spec the generator writes", async () => {
    await fc.assert(
      fc.property(specInput, (input) => {
        expect(parseSpec(input).kind).toBe("parsed");
      }),
    );
  });

  it("returns a parsed spec unchanged when it's parsed again", async () => {
    await fc.assert(
      fc.property(spec, (parsed) => {
        expect(parseSpec(parsed)).toEqual({ kind: "parsed", spec: parsed });
      }),
    );
  });
});

describe("granularityOf", () => {
  it.for([
    { dataset: samples, last: 1, step: "5m" },
    { dataset: samples, last: 2, step: "15m" },
    { dataset: samples, last: 3, step: "15m" },
    { dataset: samples, last: 4, step: "1h" },
    { dataset: samples, last: 7, step: "1h" },
    { dataset: samples, last: 12, step: "1h" },
    { dataset: samples, last: 13, step: "night" },
    { dataset: samples, last: 300, step: "night" },
    { dataset: samples, last: 301, step: "week" },
    { dataset: samples, last: 2100, step: "week" },
    { dataset: samples, last: 2101, step: "month" },
    { dataset: samples, last: 3660, step: "month" },
    { dataset: nightsDataset, last: 1, step: "night" },
    { dataset: nightsDataset, last: 300, step: "night" },
    { dataset: nightsDataset, last: 301, step: "week" },
  ] as const)(
    "picks $step for auto over $last nights of $dataset.name",
    ({ dataset, last, step }) => {
      expect(granularityOf(dataset, { nights: { last }, granularity: "auto" })).toBe(step);
    },
  );

  it("returns a named step unchanged, and undefined when there's no step", () => {
    expect(
      granularityOf(samples, { nights: { last: 1 }, granularity: Granularity.TwoSeconds }),
    ).toBe("2s");
    expect(granularityOf(samples, { nights: { last: 1 } })).toBeUndefined();
  });
});
