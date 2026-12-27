import type { Cell, ResultColumn } from "@airway/contract/api/query";
import { Granularity } from "@airway/contract/registry/define";
import { describe, expect, it } from "vitest";
import { buildRowColumns, buildRowLink, buildRowsSelection } from "../../src/explore/rows.ts";
import { querySpec } from "../support/results.ts";

const ZONE = "America/New_York";

const column = (key: string, kind: ResultColumn["kind"] = "enum"): ResultColumn => ({
  key,
  label: key,
  kind,
});

describe("buildRowColumns", () => {
  it("puts the night, the time, and the query's columns first, then the rest in dataset order", () => {
    const columns = [
      column("night", "date"),
      column("ts", "timestamp"),
      column("session", "integer"),
      column("type"),
      column("source"),
      column("duration", "number"),
    ];
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 7 },
      calculations: [{ op: "P95", column: "duration" }],
      where: { column: "source", op: "=", value: "resmed" },
      breakdowns: ["type"],
    });

    expect(
      buildRowColumns(columns, spec, []).map(({ column: { label }, at }) => [label, at]),
    ).toEqual([
      ["Night", 0],
      ["Time", 1],
      ["type", 3],
      ["duration", 5],
      ["source", 4],
      ["session", 2],
    ]);
  });

  it("lists a calculation's column once when a filter names it too", () => {
    const columns = [column("night", "date"), column("ts", "timestamp"), column("duration")];
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 7 },
      calculations: [{ op: "MAX", column: "duration" }],
      where: { column: "duration", op: ">", value: 10 },
    });

    expect(buildRowColumns(columns, spec, []).map(({ at }) => at)).toEqual([0, 1, 2]);
  });

  it("leaves out a breakdown column that has the same value in every row", () => {
    const columns = [column("night", "date"), column("type"), column("source")];
    const spec = querySpec({
      v: 2,
      dataset: "events",
      nights: { last: 7 },
      calculations: [{ op: "COUNT" }],
      breakdowns: ["type", "source"],
    });
    const night = Temporal.PlainDate.from("2026-11-24");
    const labels = (values: Cell[][]): string[] =>
      buildRowColumns(columns, spec, values).map(({ column: { label } }) => label);

    expect(
      labels([
        [night, "hypopnea", "resmed"],
        [night, "hypopnea", "airway_candidate"],
      ]),
    ).toEqual(["Night", "source"]);
    expect(labels([[night, "hypopnea", "resmed"]])).toEqual(["Night"]);
  });
});

describe("buildRowLink", () => {
  it("opens a 5-minute window centered on the row's time", () => {
    const link = buildRowLink(
      {
        night: Temporal.PlainDate.from("2026-11-24"),
        ts: Temporal.Instant.from("2026-11-25T04:00Z"),
        values: [],
      },
      [],
      ZONE,
    );

    expect(link).toBe("/waveform/2026-11-24/2026-11-25T03:57:30Z/2026-11-25T04:02:30Z");
  });

  it.for([
    {
      hour: "the first 1:30 AM (EDT)",
      ts: "2026-11-01T05:30Z",
      from: "05:27:30Z",
      to: "05:32:30Z",
    },
    {
      hour: "the second 1:30 AM (EST)",
      ts: "2026-11-01T06:30Z",
      from: "06:27:30Z",
      to: "06:32:30Z",
    },
  ])("centers the window on $hour in the fall-back night", ({ ts, from, to }) => {
    const link = buildRowLink(
      { night: Temporal.PlainDate.from("2026-10-31"), ts: Temporal.Instant.from(ts), values: [] },
      [],
      ZONE,
    );

    expect(link).toBe(`/waveform/2026-10-31/2026-11-01T${from}/2026-11-01T${to}`);
  });

  it("opens a row without a time from noon to noon in the home zone", () => {
    expect(
      buildRowLink(
        { night: Temporal.PlainDate.from("2026-11-24"), ts: null, values: [] },
        [],
        ZONE,
      ),
    ).toBe("/waveform/2026-11-24/2026-11-24T17:00:00Z/2026-11-25T17:00:00Z");
    // The fall-back night runs 25 hours.
    expect(
      buildRowLink(
        { night: Temporal.PlainDate.from("2026-10-31"), ts: null, values: [] },
        [],
        ZONE,
      ),
    ).toBe("/waveform/2026-10-31/2026-10-31T16:00:00Z/2026-11-01T17:00:00Z");
  });

  it("returns undefined for a night without detail files", () => {
    const night = Temporal.PlainDate.from("2026-11-24");
    const columns = [column("night", "date"), column("has_details", "boolean")];

    expect(
      buildRowLink({ night, ts: null, values: [night, false] }, columns, ZONE),
    ).toBeUndefined();
    expect(buildRowLink({ night, ts: null, values: [night, true] }, columns, ZONE)).toBeDefined();
  });
});

describe("buildRowsSelection", () => {
  const spec = querySpec({
    v: 2,
    dataset: "events",
    nights: { last: 30 },
    breakdowns: ["type"],
    granularity: "auto",
  });
  const result = {
    nights: {
      from: Temporal.PlainDate.from("2026-10-26"),
      to: Temporal.PlainDate.from("2026-11-24"),
    },
    series: { granularity: Granularity.Week, rows: [] },
  };
  const group = { rank: 1, breakdowns: ["obstructive_apnea"], totals: [12] };

  it("asks for the result's nights and step, the group's breakdowns, and the bucket", () => {
    const bucket = Temporal.PlainDate.from("2026-11-02");

    expect(buildRowsSelection(spec, result, { group, bucket })).toEqual({
      spec: {
        ...spec,
        nights: { from: "2026-10-26", to: "2026-11-24" },
        granularity: Granularity.Week,
      },
      breakdowns: ["obstructive_apnea"],
      bucket,
    });
  });

  it("leaves out the bucket for a selected table row", () => {
    expect(buildRowsSelection(spec, result, { group, bucket: null })).not.toHaveProperty("bucket");
  });
});
