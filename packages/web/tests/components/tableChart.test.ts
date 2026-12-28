import type { Cell } from "@airway/contract/api/query";
import { describe, expect, it } from "vitest";
import type { TableColumn } from "../../src/components/ResultTable.tsx";
import { buildTableChart, type TableChart } from "../../src/components/tableChart.ts";

type Kind = TableColumn["kind"];
type Table = { columns: TableColumn[]; rows: Cell[][] };

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const wall = (iso: string): Temporal.PlainDateTime => Temporal.PlainDateTime.from(iso);
const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);
const ms = (iso: string): number => at(iso).epochMilliseconds;

/** Returns each line's values, in x order, without their x positions. */
const valuesOf = (chart: TableChart | null): (number | null)[][] | undefined =>
  chart?.lines.map(({ data }) => data.map(([, value]) => value));

/** Returns a table whose columns have the given labels and kinds, and no units. */
const result = (columns: Record<string, Kind>, rows: Cell[][]): Table => ({
  columns: Object.entries(columns).map(([label, kind], index) => ({
    key: `c${String(index)}`,
    label,
    kind,
  })),
  rows,
});

const chartOf = ({ columns, rows }: Table): TableChart | null => buildTableChart(columns, rows);

describe("buildTableChart", () => {
  it("puts a date column on a date axis, with a line for each number column", () => {
    const chart = chartOf(
      result({ night: "date", ahi: "number", source: "text", leak: "number" }, [
        [date("2030-01-01"), 4.5, "str", 0.12],
        [date("2030-01-02"), 3, "str", 0.3],
      ]),
    );

    expect(chart).toEqual({
      x: { kind: "date", from: date("2030-01-01"), to: date("2030-01-02") },
      lines: [
        {
          column: "ahi",
          unit: { unit: "", decimals: 0 },
          data: [
            [ms("2030-01-01T00:00Z"), 4.5],
            [ms("2030-01-02T00:00Z"), 3],
          ],
        },
        {
          column: "leak",
          unit: { unit: "", decimals: 0 },
          data: [
            [ms("2030-01-01T00:00Z"), 0.12],
            [ms("2030-01-02T00:00Z"), 0.3],
          ],
        },
      ],
    });
  });

  it("spaces rows on a date axis by the number of days between their dates", () => {
    const chart = chartOf(
      result({ night: "date", n: "number" }, [
        [date("2030-01-01"), 1],
        [date("2030-01-02"), 2],
        [date("2030-01-05"), 5],
      ]),
    );
    const day = 24 * 60 * 60 * 1000;
    const xs = chart?.lines[0]?.data.map(([x]) => x) ?? [];

    expect(xs.map((x) => (x - (xs[0] ?? 0)) / day)).toEqual([0, 1, 4]);
  });

  it("puts a timestamptz column on a time axis from the first row's time to the last", () => {
    const chart = chartOf(
      result({ ts: "timestamp", n: "number" }, [
        [at("2030-01-02T03:00Z"), 2],
        [at("2030-01-02T04:00Z"), 5],
      ]),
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

  it("starts a time axis at the first row's time, truncated to the millisecond", () => {
    const chart = chartOf(
      result({ ts: "timestamp", n: "number" }, [
        [at("2030-01-02T03:00:00.0005Z"), 2],
        [at("2030-01-02T04:00Z"), 5],
      ]),
    );

    expect(chart?.x.kind === "instant" && chart.x.from.equals(at("2030-01-02T03:00Z"))).toBe(true);
  });

  // Clocks in New York skip 02:00 to 03:00 on 2030-03-10. A wall axis has no zone, so each of
  // these times has its own position.
  it("puts a timestamp without a zone on a wall axis, with each time read as UTC", () => {
    const chart = chartOf(
      result({ hour: "datetime", n: "number" }, [
        [wall("2030-03-10T01:30"), 2],
        [wall("2030-03-10T02:30"), 5],
        [wall("2030-03-10T03:30"), 3],
      ]),
    );

    expect(chart?.x).toEqual({
      kind: "wall",
      from: wall("2030-03-10T01:30"),
      to: wall("2030-03-10T03:30"),
    });
    expect(chart?.lines[0]?.data).toEqual([
      [ms("2030-03-10T01:30Z"), 2],
      [ms("2030-03-10T02:30Z"), 5],
      [ms("2030-03-10T03:30Z"), 3],
    ]);
  });

  it("uses the first time column as x", () => {
    const chart = chartOf(
      result({ night: "date", ts: "timestamp", n: "number" }, [
        [date("2030-01-01"), at("2030-01-02T03:00Z"), 2],
        [date("2030-01-02"), at("2030-01-03T03:00Z"), 5],
      ]),
    );

    expect(chart?.x.kind).toBe("date");
  });

  it("sorts the rows by x and drops a row whose x is null", () => {
    const chart = chartOf(
      result({ night: "date", n: "number" }, [
        [date("2030-01-03"), 3],
        [null, 9],
        [date("2030-01-01"), 1],
        [date("2030-01-02"), null],
      ]),
    );

    expect(valuesOf(chart)).toEqual([[1, null, 3]]);
  });

  it("breaks the line at a NaN or an infinite value", () => {
    const chart = chartOf(
      result({ night: "date", n: "number" }, [
        [date("2030-01-01"), 1],
        [date("2030-01-02"), Number.NaN],
        [date("2030-01-03"), Number.POSITIVE_INFINITY],
        [date("2030-01-04"), 4],
      ]),
    );

    expect(valuesOf(chart)).toEqual([[1, null, null, 4]]);
  });

  it("charts the first ten number columns", () => {
    const names = Array.from({ length: 12 }, (_, index) => `n${String(index)}`);
    const chart = chartOf(
      result({ night: "date", ...Object.fromEntries(names.map((name) => [name, "number"])) }, [
        [date("2030-01-01"), ...names.map(() => 1)],
        [date("2030-01-02"), ...names.map(() => 2)],
      ]),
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
  ] satisfies { name: string; columns: Record<string, Kind>; rows: Cell[][] }[])(
    "returns null for a table with $name",
    ({ columns, rows }) => {
      expect(chartOf(result(columns, rows))).toBeNull();
    },
  );

  it("sets a line's unit to its column's unit, and charts an integer column in whole numbers", () => {
    const leak = { unit: "L/min", decimals: 1 };
    const chart = buildTableChart(
      [
        { key: "bucket", label: "Night", kind: "date" },
        { key: "c0", label: "COUNT", kind: "integer" },
        { key: "c1", label: "P95(leak)", kind: "number", unit: leak },
      ],
      [
        [date("2030-01-01"), 4, 12.5],
        [date("2030-01-02"), 6, 9.25],
      ],
    );

    expect(chart?.lines.map(({ column, unit }) => ({ column, unit }))).toEqual([
      { column: "COUNT", unit: { unit: "", decimals: 0 } },
      { column: "P95(leak)", unit: leak },
    ]);
  });
});
