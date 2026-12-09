import type { Cell } from "@airway/contract/api/query";
import type { SqlKind, SqlResult } from "@airway/contract/api/sql";
import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { sqlChart, sqlColumns } from "../../src/explore/sqlResult.ts";

const ZONE = "America/New_York";
const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);
const ms = (iso: string): number => at(iso).epochMilliseconds;

/** Returns a result whose columns have the given names and kinds. */
const result = (columns: Record<string, SqlKind>, rows: Cell[][]): SqlResult => ({
  columns: Object.entries(columns).map(([name, kind]) => ({ name, kind })),
  rows,
  truncated: false,
});

describe("sqlChart", () => {
  it("puts a date column on a night axis, with a line for each number column", () => {
    const chart = sqlChart(
      result({ night: "date", ahi: "number", source: "text", leak: "number" }, [
        [date("2030-01-01"), 4.5, "str", 0.12],
        [date("2030-01-02"), 3, "str", 0.3],
      ]),
      ZONE,
    );

    expect(chart).toEqual({
      x: {
        kind: "night",
        step: SummaryStep.Night,
        buckets: [date("2030-01-01"), date("2030-01-02")],
      },
      lines: [
        { column: "ahi", unit: { unit: "", decimals: 1 }, data: [4.5, 3] },
        { column: "leak", unit: { unit: "", decimals: 2 }, data: [0.12, 0.3] },
      ],
    });
  });

  it("puts a timestamptz column on a time axis from the first row's time to the last", () => {
    const chart = sqlChart(
      result({ ts: "timestamp", n: "number" }, [
        [at("2030-01-02T03:00Z"), 2],
        [at("2030-01-02T04:00Z"), 5],
      ]),
      ZONE,
    );

    expect(chart).toEqual({
      x: { kind: "instant", from: at("2030-01-02T03:00Z"), to: at("2030-01-02T04:00Z") },
      lines: [
        {
          column: "n",
          unit: { unit: "", decimals: 0 },
          data: [
            [ms("2030-01-02T03:00Z"), 2],
            [ms("2030-01-02T04:00Z"), 5],
          ],
        },
      ],
    });
  });

  it("reads a timestamp without a zone as wall time in the home zone", () => {
    const chart = sqlChart(
      result({ hour: "datetime", n: "number" }, [
        [Temporal.PlainDateTime.from("2030-01-01T22:00"), 2],
        [Temporal.PlainDateTime.from("2030-01-01T23:00"), 5],
      ]),
      ZONE,
    );

    expect(chart?.x).toEqual({
      kind: "instant",
      from: at("2030-01-02T03:00Z"),
      to: at("2030-01-02T04:00Z"),
    });
  });

  it("uses the first time column as x", () => {
    const chart = sqlChart(
      result({ night: "date", ts: "timestamp", n: "number" }, [
        [date("2030-01-01"), at("2030-01-02T03:00Z"), 2],
        [date("2030-01-02"), at("2030-01-03T03:00Z"), 5],
      ]),
      ZONE,
    );

    expect(chart?.x.kind).toBe("night");
  });

  it("sorts the rows by x and drops a row whose x is null", () => {
    const chart = sqlChart(
      result({ night: "date", n: "number" }, [
        [date("2030-01-03"), 3],
        [null, 9],
        [date("2030-01-01"), 1],
        [date("2030-01-02"), null],
      ]),
      ZONE,
    );

    expect(chart?.lines.map(({ data }) => data)).toEqual([[1, null, 3]]);
  });

  it("breaks the line at a NaN or an infinite value", () => {
    const chart = sqlChart(
      result({ night: "date", n: "number" }, [
        [date("2030-01-01"), 1],
        [date("2030-01-02"), Number.NaN],
        [date("2030-01-03"), Number.POSITIVE_INFINITY],
        [date("2030-01-04"), 4],
      ]),
      ZONE,
    );

    expect(chart?.lines.map(({ data }) => data)).toEqual([[1, null, null, 4]]);
  });

  it("charts the first ten number columns", () => {
    const names = Array.from({ length: 12 }, (_, index) => `n${String(index)}`);
    const chart = sqlChart(
      result({ night: "date", ...Object.fromEntries(names.map((name) => [name, "number"])) }, [
        [date("2030-01-01"), ...names.map(() => 1)],
        [date("2030-01-02"), ...names.map(() => 2)],
      ]),
      ZONE,
    );

    expect(chart?.lines.map(({ column }) => column)).toEqual(names.slice(0, 10));
  });

  it.each([
    {
      name: "no time column",
      columns: { type: "text", n: "number" },
      rows: [
        ["hypopnea", 2],
        ["central_apnea", 5],
      ],
    },
    {
      name: "no number column",
      columns: { night: "date", type: "text" },
      rows: [
        [date("2030-01-01"), "hypopnea"],
        [date("2030-01-02"), "hypopnea"],
      ],
    },
    {
      name: "a repeated date",
      columns: { night: "date", type: "text", n: "number" },
      rows: [
        [date("2030-01-01"), "hypopnea", 2],
        [date("2030-01-01"), "central_apnea", 5],
        [date("2030-01-02"), "hypopnea", 1],
      ],
    },
    {
      name: "a repeated time",
      columns: { ts: "timestamp", n: "number" },
      rows: [
        [at("2030-01-02T03:00Z"), 2],
        [at("2030-01-02T03:00Z"), 5],
      ],
    },
    {
      name: "two times in the same millisecond",
      columns: { ts: "timestamp", n: "number" },
      rows: [
        [at("2030-01-02T03:00:00.0001Z"), 2],
        [at("2030-01-02T03:00:00.0002Z"), 5],
      ],
    },
    {
      name: "one row",
      columns: { ts: "timestamp", n: "number" },
      rows: [[at("2030-01-02T03:00Z"), 2]],
    },
  ] satisfies { name: string; columns: Record<string, SqlKind>; rows: Cell[][] }[])(
    "returns null for a result with $name",
    ({ columns, rows }) => {
      expect(sqlChart(result(columns, rows), ZONE)).toBeNull();
    },
  );
});

describe("sqlColumns", () => {
  it("sets each number column's decimals to the most that any of its values needs, up to three", () => {
    const columns = sqlColumns(
      result({ night: "date", whole: "number", tenths: "number", long: "number" }, [
        [date("2030-01-01"), 12, 0.5, 1 / 3],
        // Float arithmetic returns 0.1 + 0.2 as 0.30000000000000004, and the column still needs one decimal.
        [date("2030-01-02"), null, 0.1 + 0.2, 4],
      ]),
    );

    expect(columns).toEqual([
      { key: "c0", label: "night", kind: "date" },
      { key: "c1", label: "whole", kind: "number", unit: { unit: "", decimals: 0 } },
      { key: "c2", label: "tenths", kind: "number", unit: { unit: "", decimals: 1 } },
      { key: "c3", label: "long", kind: "number", unit: { unit: "", decimals: 3 } },
    ]);
  });

  it("ignores a NaN value when it sets a column's decimals", () => {
    const columns = sqlColumns(result({ whole: "number" }, [[12], [Number.NaN]]));

    expect(columns).toEqual([
      { key: "c0", label: "whole", kind: "number", unit: { unit: "", decimals: 0 } },
    ]);
  });
});
