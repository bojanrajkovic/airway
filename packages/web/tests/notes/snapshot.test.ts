import type { Snapshot } from "@airway/contract/api/procedures";
import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it } from "vitest";
import { isOutdated, buildSnapshotTable } from "../../src/notes/snapshot.ts";
import { GROUPS_SNAPSHOT, HOURS_BY_TYPE_SNAPSHOT, NIGHTS_SNAPSHOT } from "../support/findings.ts";

type Stored = Snapshot["result"];

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const at = (iso: string): Temporal.Instant => Temporal.Instant.from(iso);
const barMaxes = (result: Stored): (number | undefined)[] =>
  buildSnapshotTable(result).columns.map(({ barMax }) => barMax);
const stored = (columns: Stored["columns"], rows: Stored["rows"]): Stored => ({
  columns,
  rows,
  truncated: false,
});

describe("isOutdated", () => {
  it.each([
    { name: "the same current version", current: 1, expected: false },
    { name: "a later current version", current: 2, expected: true },
    { name: "no current version, before the first import", current: null, expected: false },
  ])("returns $expected for a version 1 snapshot and $name", ({ current, expected }) => {
    expect(isOutdated(GROUPS_SNAPSHOT, current)).toBe(expected);
  });
});

describe("buildSnapshotTable", () => {
  it("reads a week step from the bucket column's label", () => {
    const { chart } = buildSnapshotTable(
      stored(
        [
          { key: "bucket", label: "Week", kind: "date" },
          { key: "c0", label: "COUNT", kind: "integer" },
        ],
        [
          ["2026-11-16", 12],
          ["2026-11-23", 9],
        ],
      ),
    );

    expect(chart?.x).toMatchObject({ kind: "date", step: SummaryStep.Week });
  });

  it("reads a date column's text as dates and a timestamp column's text as instants", () => {
    const { rows } = buildSnapshotTable(
      stored(
        [
          { key: "bucket", label: "Night", kind: "date" },
          { key: "b0", label: "type", kind: "enum" },
          { key: "c0", label: "MIN(ts)", kind: "timestamp" },
          { key: "c1", label: "COUNT", kind: "integer" },
        ],
        [
          ["2026-12-01", "hypopnea", "2026-12-02T03:05:00Z", 4],
          ["2026-12-01", "rera", null, 0],
        ],
      ),
    );

    expect(rows).toEqual([
      [date("2026-12-01"), "hypopnea", at("2026-12-02T03:05:00Z"), 4],
      [date("2026-12-01"), "rera", null, 0],
    ]);
  });

  it("charts each calculation of a snapshot with one row per bucket, and leaves barMax unset", () => {
    const { chart, columns } = buildSnapshotTable(NIGHTS_SNAPSHOT.result);

    expect(chart?.x).toEqual({
      kind: "date",
      from: date("2026-11-28"),
      to: date("2026-12-01"),
      step: SummaryStep.Night,
    });
    expect(chart?.lines.map(({ column, unit }) => ({ column, unit }))).toEqual([
      { column: "COUNT", unit: { unit: "", decimals: 0 } },
      { column: "AVG(duration)", unit: { unit: "s", decimals: 1 } },
    ]);
    expect(columns.map(({ barMax }) => barMax)).toEqual([undefined, undefined, undefined]);
  });

  it("sets each calculation's largest value as its barMax when no column can be the x axis", () => {
    const { chart, columns } = buildSnapshotTable(GROUPS_SNAPSHOT.result);

    expect(chart).toBeNull();
    // AVG(duration) has a null value, and the column still has a barMax.
    expect(columns.map(({ barMax }) => barMax)).toEqual([undefined, 1204, 21.5]);
  });

  it("returns a null chart and leaves barMax unset for a snapshot with several rows per bucket", () => {
    const { chart, columns } = buildSnapshotTable(HOURS_BY_TYPE_SNAPSHOT.result);

    expect(chart).toBeNull();
    expect(columns.map(({ barMax }) => barMax)).toEqual([undefined, undefined, undefined]);
  });

  it("charts over a date breakdown, and omits a numeric breakdown from the lines", () => {
    const { chart } = buildSnapshotTable(
      stored(
        [
          { key: "b0", label: "night", kind: "date" },
          { key: "b1", label: "session", kind: "integer" },
          { key: "c0", label: "COUNT", kind: "integer" },
        ],
        [
          ["2026-11-30", 1, 12],
          ["2026-12-01", 1, 9],
        ],
      ),
    );

    expect(chart?.x.kind).toBe("date");
    expect(chart?.lines.map(({ column }) => column)).toEqual(["COUNT"]);
  });

  it("doesn't use a calculation that returns a time as the x axis", () => {
    const result = stored(
      [
        { key: "b0", label: "type", kind: "enum" },
        { key: "c0", label: "MIN(ts)", kind: "timestamp" },
        { key: "c1", label: "COUNT", kind: "integer" },
      ],
      [
        ["hypopnea", "2026-12-02T03:05:00Z", 4],
        ["rera", "2026-12-02T04:10:00Z", 1],
      ],
    );

    expect(buildSnapshotTable(result).chart).toBeNull();
    expect(barMaxes(result)).toEqual([undefined, undefined, 4]);
  });

  it.each([
    { name: "a negative value", rows: [["hypopnea", -2] as const, ["rera", 5] as const] },
    { name: "only zeros", rows: [["hypopnea", 0] as const, ["rera", 0] as const] },
    { name: "one row", rows: [["hypopnea", 5] as const] },
  ])("leaves barMax unset for a column with $name", ({ rows }) => {
    const result = stored(
      [
        { key: "b0", label: "type", kind: "enum" },
        { key: "c0", label: "SUM(flow)", kind: "number", unit: { unit: "L/min", decimals: 1 } },
      ],
      rows.map((row) => [...row]),
    );

    expect(barMaxes(result)).toEqual([undefined, undefined]);
  });
});
