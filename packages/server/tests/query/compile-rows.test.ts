import { BucketSelection } from "@airway/contract/api/procedures";
import { describe, expect, test } from "vitest";
import { compileRows } from "../../src/query/compile-rows.ts";

const OPTIONS = {
  zone: "America/New_York",
  nights: {
    from: Temporal.PlainDate.from("2030-01-01"),
    to: Temporal.PlainDate.from("2030-01-31"),
  },
};

type Selection = { spec: Record<string, unknown>; bucket?: unknown; breakdowns: unknown[] };

const selection = ({ spec, ...rest }: Selection): BucketSelection =>
  BucketSelection.parse({
    spec: { v: 2, nights: { from: "2030-01-01", to: "2030-01-31" }, ...spec },
    ...rest,
  });

describe("compileRows", () => {
  test("lists a group's rows in one hour bucket, and reads only the nights that can hold the hour", () => {
    const { statement, columns } = compileRows(
      selection({
        spec: {
          dataset: "events",
          where: { column: "duration", op: ">", value: 10 },
          breakdowns: ["type", "session"],
          granularity: "1h",
        },
        bucket: Temporal.Instant.from("2030-01-15T06:00:00Z"),
        breakdowns: ["hypopnea", null],
      }),
      OPTIONS,
    );

    expect(statement.text).toMatchInlineSnapshot(`
      "select "night", "ts", "session", (extract(hour from ts at time zone $1)::int), "type", "source", "outside_mask_on", "excluded_by", "duration"
      from "events"
      where night between $2::date and $3::date and ("duration" > $4::float8)
        and date_trunc('hour', ts, $1) = $5::timestamptz
        and "type" is not distinct from $6::text
        and "session" is not distinct from $7::int8
      order by ts
      limit $8::int4"
    `);
    expect(statement.values).toMatchInlineSnapshot(`
      [
        "America/New_York",
        "2030-01-14",
        "2030-01-15",
        10,
        "2030-01-15T06:00:00Z",
        "hypopnea",
        null,
        101,
      ]
    `);
    expect(columns.map(({ key }) => key)).toEqual([
      "night",
      "ts",
      "session",
      "hour_of_night",
      "type",
      "source",
      "outside_mask_on",
      "excluded_by",
      "duration",
    ]);
    expect(columns.at(-1)?.unit?.unit).toBe("s");
  });

  test("lists the rows of the whole night range when the selection has no bucket", () => {
    const { statement } = compileRows(
      selection({ spec: { dataset: "events", granularity: "1h" }, breakdowns: [] }),
      OPTIONS,
    );

    expect(statement.text).toMatchInlineSnapshot(`
      "select "night", "ts", "session", (extract(hour from ts at time zone $1)::int), "type", "source", "outside_mask_on", "excluded_by", "duration"
      from "events"
      where night between $2::date and $3::date
      order by ts
      limit $4::int4"
    `);
    expect(statement.values).toEqual(["America/New_York", "2030-01-01", "2030-01-31", 101]);
  });

  test("orders the nights dataset by night, and reads a week bucket's seven nights", () => {
    const { statement } = compileRows(
      selection({
        spec: { dataset: "nights", granularity: "week" },
        bucket: Temporal.PlainDate.from("2030-01-28"),
        breakdowns: [],
      }),
      OPTIONS,
    );

    expect(statement.text).toContain("order by night");
    // The week runs past the query's last night, so the range ends at that night.
    expect(statement.values).toEqual(["2030-01-28", "2030-01-31", "2030-01-28", 101]);
  });
});

describe("BucketSelection", () => {
  const spec = { v: 2, dataset: "events", nights: { last: 7 }, breakdowns: ["type"] };

  test("refuses a selection without a value for each breakdown", () => {
    expect(BucketSelection.safeParse({ spec, breakdowns: [] }).success).toBe(false);
  });

  test("refuses a date as the bucket of a step shorter than a night, and an instant for a week", () => {
    const hourly = { ...spec, granularity: "1h" };
    const weekly = { ...spec, granularity: "week" };
    const date = Temporal.PlainDate.from("2030-01-28");
    const instant = Temporal.Instant.from("2030-01-28T05:00:00Z");
    const parse = (query: object, bucket: unknown): boolean =>
      BucketSelection.safeParse({ spec: query, bucket, breakdowns: ["hypopnea"] }).success;

    expect([parse(hourly, instant), parse(weekly, date)]).toEqual([true, true]);
    expect([parse(hourly, date), parse(weekly, instant)]).toEqual([false, false]);
  });

  test("refuses a bucket for a query that has no granularity", () => {
    const bucket = Temporal.PlainDate.from("2030-01-28");

    expect(BucketSelection.safeParse({ spec, bucket, breakdowns: ["hypopnea"] }).success).toBe(
      false,
    );
  });
});
