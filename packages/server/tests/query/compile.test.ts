import { spec as anySpec } from "@airway/contract/query/arbitrary";
import { listFilters, mapFilters } from "@airway/contract/query/condition";
import { querySpec, type Filter, type QuerySpec } from "@airway/contract/query/spec";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { compile } from "../../src/query/compile.ts";

const OPTIONS = {
  zone: "America/Chicago",
  nights: {
    from: Temporal.PlainDate.from("2026-01-01"),
    to: Temporal.PlainDate.from("2026-01-31"),
  },
};
const RANGE = ["2026-01-01", "2026-01-31"];

/** Lists the spec clauses that a test sets. `parseSpec` validates them. */
type Clauses = { dataset: string; [clause: string]: unknown };

/** Compiles a spec that has only the clauses a test sets. */
function compiled(clauses: Clauses) {
  return compile(querySpec.parse({ v: 2, nights: { last: 1 }, ...clauses }), OPTIONS);
}

describe("compile", () => {
  test("counts a dataset's rows in the night range", () => {
    expect(compiled({ dataset: "events" }).totals).toEqual({
      text: 'select count(*) as c0\nfrom "events"\nwhere night between $1::date and $2::date',
      values: RANGE,
    });
  });

  test.for<[string, Clauses, string, unknown[]]>([
    [
      "= compares with the value",
      { dataset: "events", where: { column: "type", op: "=", value: "hypopnea" } },
      '"type" = $3::text',
      ["hypopnea"],
    ],
    [
      "!= also matches a row with no value",
      { dataset: "events", where: { column: "duration", op: "!=", value: 10 } },
      '"duration" is distinct from $3::float8',
      [10],
    ],
    [
      "> converts a display value to the stored unit",
      { dataset: "samples", where: { column: "leak", op: ">", value: 24 } },
      '"leak" > $3::float8',
      [0.4],
    ],
    [
      ">= converts millilitres to litres",
      { dataset: "breaths", where: { column: "inspiratory_volume", op: ">=", value: 500 } },
      '"inspiratory_volume" >= $3::float8',
      [0.5],
    ],
    [
      "< compares a time as text with a cast",
      {
        dataset: "events",
        where: { column: "ts", op: "<", value: "2026-01-02T02:00:00-06:00" },
      },
      '"ts" < $3::timestamptz',
      ["2026-01-02T02:00:00-06:00"],
    ],
    [
      "<= compares a date as text with a cast",
      { dataset: "events", where: { column: "night", op: "<=", value: "2026-01-15" } },
      '"night" <= $3::date',
      ["2026-01-15"],
    ],
    [
      "= compares a boolean",
      { dataset: "events", where: { column: "outside_mask_on", op: "=", value: true } },
      '"outside_mask_on" = $3::bool',
      [true],
    ],
    [
      "in binds its list as one array, with integers as int8",
      { dataset: "events", where: { column: "session", op: "in", value: [1, 3_000_000_000] } },
      '"session" = any($3::int8[])',
      [[1, 3_000_000_000]],
    ],
    [
      "not-in also matches a row with no value",
      {
        dataset: "events",
        where: { column: "type", op: "not-in", value: ["hypopnea", "arousal"] },
      },
      '("type" <> all($3::text[]) or "type" is null)',
      [["hypopnea", "arousal"]],
    ],
    [
      "exists keeps the rows with a value",
      { dataset: "events", where: { column: "duration", op: "exists" } },
      '"duration" is not null',
      [],
    ],
    [
      "does-not-exist keeps the rows with no value",
      { dataset: "events", where: { column: "duration", op: "does-not-exist" } },
      '"duration" is null',
      [],
    ],
    [
      "a computed column binds the home zone before its value",
      { dataset: "events", where: { column: "hour_of_night", op: "=", value: 2 } },
      "(extract(hour from ts at time zone $3)::int) = $4::int8",
      ["America/Chicago", 2],
    ],
  ])("filter: %s", ([, clauses, predicate, values]) => {
    const { totals } = compiled(clauses);

    expect(totals.text).toBe(
      `select count(*) as c0\nfrom "${clauses.dataset}"\nwhere night between $1::date and $2::date and (${predicate})`,
    );
    expect(totals.values).toEqual([...RANGE, ...values]);
  });

  test.for<[string, string]>([
    ["and", " and "],
    ["or", " or "],
  ])("joins filters with %s inside the night range", ([word, joiner]) => {
    const { totals } = compiled({
      dataset: "events",
      where: {
        [word]: [
          { column: "type", op: "=", value: "hypopnea" },
          { column: "session", op: ">", value: 1 },
        ],
      },
    });

    expect(totals.text).toContain(
      `where night between $1::date and $2::date and ("type" = $3::text${joiner}"session" > $4::int8)`,
    );
  });

  test("puts each nested group in its own parentheses", () => {
    const session = (value: number): unknown => ({ column: "session", op: "=", value });
    const { totals } = compiled({
      dataset: "events",
      where: { and: [session(1), { or: [session(2), { and: [session(3), session(4)] }] }] },
    });

    expect(totals.text).toContain(
      '$2::date and ("session" = $3::int8 and ("session" = $4::int8 or ("session" = $5::int8 and "session" = $6::int8)))',
    );
    expect(totals.values).toEqual([...RANGE, 1, 2, 3, 4]);
  });

  test("binds the home zone once for every column that reads it", () => {
    const { totals } = compiled({
      dataset: "events",
      calculations: [{ op: "COUNT_DISTINCT", column: "hour_of_night" }],
      where: {
        and: [
          { column: "hour_of_night", op: ">=", value: 1 },
          { column: "hour_of_night", op: "<", value: 4 },
        ],
      },
    });

    expect(totals).toEqual({
      text: [
        "select count(distinct (extract(hour from ts at time zone $3)::int)) as c0",
        'from "events"',
        "where night between $1::date and $2::date and ((extract(hour from ts at time zone $3)::int) >= $4::int8 and (extract(hour from ts at time zone $3)::int) < $5::int8)",
      ].join("\n"),
      values: [...RANGE, "America/Chicago", 1, 4],
    });
  });

  test.for<[Clauses, string]>([
    [{ dataset: "samples", calculations: [{ op: "COUNT" }] }, "count(*)"],
    [
      { dataset: "samples", calculations: [{ op: "COUNT_DISTINCT", column: "session" }] },
      'count(distinct "session")',
    ],
    [{ dataset: "samples", calculations: [{ op: "SUM", column: "leak" }] }, 'sum("leak")'],
    [{ dataset: "samples", calculations: [{ op: "AVG", column: "leak" }] }, 'avg("leak")'],
    [{ dataset: "samples", calculations: [{ op: "MIN", column: "ts" }] }, 'min("ts")'],
    [{ dataset: "samples", calculations: [{ op: "MAX", column: "night" }] }, 'max("night")'],
    [
      { dataset: "samples", calculations: [{ op: "P95", column: "leak" }] },
      'percentile_cont(0.95) within group (order by "leak")',
    ],
    [
      { dataset: "samples", calculations: [{ op: "P001", column: "leak" }] },
      'percentile_cont(0.001) within group (order by "leak")',
    ],
    [
      { dataset: "sessions", calculations: [{ op: "AVG", column: "duration" }] },
      "avg(((extract(epoch from ended_at - ts) / 60)::double precision))",
    ],
  ])("calculation: $0.calculations.0.op compiles to %s", ([clauses, aggregate]) => {
    expect(compiled(clauses).totals.text).toBe(
      `select ${aggregate} as c0\nfrom "${clauses.dataset}"\nwhere night between $1::date and $2::date`,
    );
  });

  test("computes several percentiles of one column with one array aggregate", () => {
    const { totals } = compiled({
      dataset: "samples",
      calculations: [
        { op: "P95", column: "leak" },
        { op: "P50", column: "pressure" },
        { op: "P50", column: "leak" },
      ],
    });

    expect(totals.text.split("\n")[0]).toBe(
      'select (percentile_cont(array[0.95, 0.5]) within group (order by "leak"))[1] as c0, percentile_cont(0.5) within group (order by "pressure") as c1, (percentile_cont(array[0.95, 0.5]) within group (order by "leak"))[2] as c2',
    );
  });

  test("describes each calculation's values, with units for a metric", () => {
    const { totals, columns } = compiled({
      dataset: "samples",
      calculations: [
        { op: "P95", column: "leak" },
        { op: "COUNT" },
        { op: "COUNT_DISTINCT", column: "leak" },
        { op: "MAX", column: "ts" },
        { op: "AVG", column: "respiratory_rate" },
      ],
    });

    expect(totals.text).toContain(" as c0, count(*) as c1, ");
    expect(columns).toEqual([
      {
        key: "c0",
        label: "P95(leak)",
        kind: "number",
        stored: { unit: "L/s", decimals: 2 },
        unit: { unit: "L/min", decimals: 1 },
      },
      { key: "c1", label: "COUNT", kind: "integer" },
      { key: "c2", label: "COUNT_DISTINCT(leak)", kind: "integer" },
      { key: "c3", label: "MAX(ts)", kind: "timestamp" },
      {
        key: "c4",
        label: "AVG(respiratory_rate)",
        kind: "number",
        stored: { unit: "bpm", decimals: 1 },
        unit: { unit: "bpm", decimals: 1 },
      },
    ]);
  });

  test("groups by breakdowns, keeps the groups that pass the havings, and ranks them", () => {
    const { totals, columns } = compiled({
      dataset: "events",
      calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
      breakdowns: ["type", "hour_of_night"],
      havings: [{ calculate_op: "P95", column: "duration", op: ">", value: 10 }],
      limit: 5,
    });

    expect(totals).toEqual({
      text: [
        "select * from (",
        'select "type" as b0, (extract(hour from ts at time zone $3)::int) as b1, count(*) as c0, percentile_cont(0.95) within group (order by "duration") as c1',
        'from "events"',
        "where night between $1::date and $2::date",
        "group by b0, b1",
        ") g",
        "where c1 > $4::float8",
        "order by c0 desc nulls last, b0 asc nulls last, b1 asc nulls last",
        "limit $5::int4",
      ].join("\n"),
      values: [...RANGE, "America/Chicago", 10, 6],
    });
    expect(columns.map(({ key, label, kind }) => [key, label, kind])).toEqual([
      ["b0", "type", "enum"],
      ["b1", "hour_of_night", "integer"],
      ["c0", "COUNT", "integer"],
      ["c1", "P95(duration)", "number"],
    ]);
  });

  test.for<[string, Clauses, string]>([
    [
      "the first calculation descending, then each breakdown",
      { dataset: "events", breakdowns: ["type", "session", "source"] },
      "c0 desc nulls last, b0 asc nulls last, b1 asc nulls last, b2 asc nulls last",
    ],
    [
      "an order on a calculation, then each breakdown",
      {
        dataset: "events",
        calculations: [{ op: "COUNT" }, { op: "MAX", column: "duration" }],
        breakdowns: ["type"],
        orders: [{ op: "MAX", column: "duration", order: "ascending" }],
      },
      "c1 asc nulls last, b0 asc nulls last",
    ],
    [
      "an order on a breakdown, then the breakdowns it leaves out",
      {
        dataset: "events",
        breakdowns: ["type", "session"],
        orders: [{ column: "session" }, { op: "COUNT" }],
      },
      "b1 desc nulls last, c0 desc nulls last, b0 asc nulls last",
    ],
  ])("orders groups by %s", ([, clauses, keys]) => {
    const { text } = compiled(clauses).totals;

    expect(text).toContain(`\norder by ${keys}\nlimit `);
  });

  test.for<[string, Clauses, string, unknown]>([
    [
      "a metric's total with a number in the stored unit",
      {
        dataset: "samples",
        calculations: [{ op: "P95", column: "leak" }],
        havings: [{ calculate_op: "P95", column: "leak", op: ">=", value: 24 }],
      },
      "c0 >= $3::float8",
      0.4,
    ],
    [
      "a count with a number",
      { dataset: "samples", havings: [{ calculate_op: "COUNT", op: "!=", value: 2.5 }] },
      "c0 is distinct from $3::float8",
      2.5,
    ],
    [
      "the latest time with a time",
      {
        dataset: "samples",
        calculations: [{ op: "MAX", column: "ts" }],
        havings: [{ calculate_op: "MAX", column: "ts", op: "<", value: "2026-01-02T00:00:00Z" }],
      },
      "c0 < $3::timestamptz",
      "2026-01-02T00:00:00Z",
    ],
    [
      "the earliest night with a date",
      {
        dataset: "samples",
        calculations: [{ op: "COUNT" }, { op: "MIN", column: "night" }],
        havings: [{ calculate_op: "MIN", column: "night", op: "=", value: "2026-01-02" }],
      },
      "c1 = $3::date",
      "2026-01-02",
    ],
  ])("a having compares %s", ([, clauses, predicate, value]) => {
    const { text, values } = compiled(clauses).totals;

    expect(text).toContain(`\n) g\nwhere ${predicate}\norder by `);
    expect(values).toEqual([...RANGE, value, 101]);
  });

  test("leaves series undefined for a spec without a granularity", () => {
    expect(compiled({ dataset: "events" }).series).toBeUndefined();
  });

  test.for<[string, string, string]>([
    ["samples", "2s", "date_bin('2 seconds', ts, timestamptz '2000-01-01T00:00:00Z')"],
    ["samples", "30s", "date_bin('30 seconds', ts, timestamptz '2000-01-01T00:00:00Z')"],
    ["samples", "1m", "date_bin('1 minute', ts, timestamptz '2000-01-01T00:00:00Z')"],
    ["samples", "5m", "date_bin('5 minutes', ts, timestamptz '2000-01-01T00:00:00Z')"],
    ["samples", "15m", "date_bin('15 minutes', ts, timestamptz '2000-01-01T00:00:00Z')"],
    ["samples", "night", "night"],
    ["nights", "week", "date_trunc('week', night::timestamp)::date"],
    ["nights", "month", "date_trunc('month', night::timestamp)::date"],
  ])("buckets %s by %s", ([dataset, granularity, bucket]) => {
    const { series } = compiled({ dataset, granularity });

    expect(series).toEqual({
      granularity,
      statement: {
        text: [
          "select 1 as rank, buckets.bucket, buckets.c0 from (",
          `select ${bucket} as bucket, count(*) as c0`,
          `from "${dataset}"`,
          "where night between $1::date and $2::date",
          "group by bucket",
          ") buckets",
          "order by buckets.bucket",
        ].join("\n"),
        values: RANGE,
      },
    });
  });

  test("buckets by the hour on the home zone's clock", () => {
    const { series } = compiled({ dataset: "samples", granularity: "1h" });

    expect(series?.statement.text).toContain("select date_trunc('hour', ts, $1) as bucket, ");
    expect(series?.statement.values).toEqual(["America/Chicago", ...RANGE]);
  });

  test("resolves auto to a step from the number of nights that the query reads", () => {
    // The spec's range is one night, and compile reads a range of 31 nights.
    expect(compiled({ dataset: "samples", granularity: "auto" }).series?.granularity).toBe("night");
  });

  test("joins each bucket to its group among the top groups", () => {
    const { series } = compiled({
      dataset: "events",
      breakdowns: ["type", "session"],
      havings: [{ calculate_op: "COUNT", op: ">", value: 2 }],
      limit: 5,
      granularity: "night",
    });

    expect(series?.statement).toEqual({
      text: [
        "with top as (",
        "select *, row_number() over (order by c0 desc nulls last, b0 asc nulls last, b1 asc nulls last) as rank from (",
        'select "type" as b0, "session" as b1, count(*) as c0',
        'from "events"',
        "where night between $3::date and $4::date",
        "group by b0, b1",
        ") g",
        "where c0 > $5::float8",
        "order by rank",
        "limit $6::int4",
        "), buckets as (",
        'select "type" as b0, "session" as b1, night as bucket, count(*) as c0',
        'from "events"',
        "where night between $1::date and $2::date",
        "group by b0, b1, bucket",
        ")",
        "select top.rank, buckets.bucket, buckets.c0",
        "from buckets",
        "join top on buckets.b0 is not distinct from top.b0 and buckets.b1 is not distinct from top.b1",
        "order by top.rank, buckets.bucket",
      ].join("\n"),
      values: [...RANGE, ...RANGE, 2, 5],
    });
  });

  test("joins every bucket to the one group when a having has no breakdowns", () => {
    const { series } = compiled({
      dataset: "events",
      havings: [{ calculate_op: "COUNT", op: ">", value: 2 }],
      granularity: "night",
    });

    expect(series?.statement.text).toContain("\nfrom buckets\njoin top on true\n");
  });
});

const HOSTILE = fc.constantFrom(
  "'; drop table nights; --",
  "$1",
  '"night"',
  "\\",
  "\u0000\n",
  "💤' or 1=1",
);

/** Replaces each text value of a filter with a hostile one, and each number with another number. */
function swapped(filter: Filter, hostile: string): Filter {
  const swap = (value: number | string | boolean): number | string | boolean => {
    if (typeof value === "string") {
      return hostile;
    }

    return typeof value === "number" ? value + 1 : !value;
  };

  if (!("value" in filter)) {
    return filter;
  }

  const value = Array.isArray(filter.value) ? filter.value.map(swap) : swap(filter.value);

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the swap replaces each value with one of the same shape, and the parser would reject the new values
  return { ...filter, value } as Filter;
}

describe("compile, for any spec", () => {
  test("writes the same SQL text for any filter and having values, and binds each value", async () => {
    await fc.assert(
      fc.property(anySpec, HOSTILE, (spec: QuerySpec, hostile) => {
        // The parser rejects free text, so the test builds the hostile spec without calling the parser.
        const changed: QuerySpec = {
          ...spec,
          ...(spec.where === undefined
            ? {}
            : { where: mapFilters(spec.where, (filter) => swapped(filter, hostile)) }),
          havings: spec.havings.map((having) => ({
            ...having,
            value: typeof having.value === "string" ? hostile : having.value + 1,
          })),
        };
        const texts = [
          ...listFilters(spec.where).filter(
            (filter) =>
              "value" in filter && [filter.value].flat().some((v) => typeof v === "string"),
          ),
          ...spec.havings.filter(({ value }) => typeof value === "string"),
        ];

        const original = compile(spec, OPTIONS).totals;
        const { text, values = [] } = compile(changed, OPTIONS).totals;

        expect(text).toBe(original.text);
        expect(values.flat().filter((value) => value === hostile).length).toBeGreaterThanOrEqual(
          texts.length,
        );
      }),
    );
  });
});
