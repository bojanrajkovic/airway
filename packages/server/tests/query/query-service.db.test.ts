// This file can start an OpenTelemetry SDK because the db project isolates each test file.
import { Writable } from "node:stream";
import { querySpec, type QuerySpec } from "@airway/contract/query/spec";
import { DERIVED_VERSION } from "@airway/derived/ddl";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { loadDerived } from "@airway/synthetic/load";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import type { DbModule } from "../../src/db/module.ts";
import { QueryService } from "../../src/query/query-service.ts";
import { testDb } from "../support/core.ts";
import { ran } from "../support/run.ts";

const { spans } = inMemoryTelemetry();

const ZONE = "America/New_York";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const START = Temporal.PlainDate.from("2030-01-31");
const { nights } = generateSyntheticNights({
  seed: 11,
  nights: 3,
  start: START,
  zone: ZONE,
  cases: [EdgeCaseName.FallBack],
});
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt });
const LAST = START.add({ days: 2 });
const fallBack = nights.at(-1)?.night ?? START;
// Noon in New York on the day after the third night, so that night is last night.
const NOW = LAST.add({ days: 1 }).toZonedDateTime({ timeZone: ZONE, plainTime: "12:00" });

const lines: string[] = [];
const logger = pino(
  { level: "debug" },
  new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  }),
);

let db: DbModule | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

/** Loads the synthetic nights into the file's database once, and returns a service that reads it. */
async function service(databaseUrl: string): Promise<QueryService> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });
  await loading;
  db ??= testDb(databaseUrl, { logger });

  return new QueryService(db.getRunner("api"), () => NOW.toInstant(), ZONE);
}

afterAll(async () => {
  await db?.[Symbol.asyncDispose]();
});

const parsed = (clauses: { dataset: string; [clause: string]: unknown }): QuerySpec =>
  querySpec.parse({ v: 2, nights: { last: 3 }, ...clauses });
const never = (): AbortSignal => new AbortController().signal;

// Loading the nights can take longer than Vitest's default timeout.
describe("QueryService.run", { timeout: 30_000 }, () => {
  test("counts the events of the last three nights by hour of the night", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);
    const expected = rows.events.filter(
      ({ night }) =>
        Temporal.PlainDate.compare(night, START) >= 0 &&
        Temporal.PlainDate.compare(night, LAST) <= 0,
    );

    const { result } = ran(
      await queries.run(parsed({ dataset: "events", breakdowns: ["hour_of_night"] }), never()),
    );

    expect(expected.length).toBeGreaterThan(0);
    expect(result.columns.map(({ key, label }) => [key, label])).toEqual([
      ["b0", "hour_of_night"],
      ["c0", "COUNT"],
    ]);
    expect(result.groups.reduce((sum, { totals: [count] }) => sum + Number(count), 0)).toBe(
      expected.length,
    );
    expect(result.series).toBeUndefined();
    expect(result.nights.from.until(result.nights.to).days).toBe(2);
    expect(result.truncated).toBe(false);
  });

  test("returns the derived_version that the import wrote", async ({ databaseUrl }) => {
    const queries = await service(databaseUrl);

    const { derivedVersion } = ran(await queries.run(parsed({ dataset: "nights" }), never()));

    expect(derivedVersion).toBe(DERIVED_VERSION);
  });

  test("returns a series whose buckets add up to each group's total, in display units", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);

    const { columns, groups, series } = ran(
      await queries.run(
        parsed({
          dataset: "samples",
          nights: { from: fallBack.toString(), to: fallBack.toString() },
          calculations: [{ op: "COUNT" }, { op: "MAX", column: "leak" }],
          granularity: "night",
        }),
        never(),
      ),
    ).result;

    // One night has one bucket, so the bucket's values equal the totals.
    expect(columns[1]?.unit?.unit).toBe("L/min");
    expect(series?.granularity).toBe("night");
    expect(series?.rows).toEqual([{ group: 1, bucket: fallBack, values: groups[0]?.totals }]);
  });

  test("marks the result truncated when the query has more groups than the limit", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);

    const { groups, truncated } = ran(
      await queries.run(
        parsed({ dataset: "events", breakdowns: ["hour_of_night"], limit: 1 }),
        never(),
      ),
    ).result;

    expect(groups).toHaveLength(1);
    expect(truncated).toBe(true);
  });

  test("returns totals over every matched row when the limit and a having leave groups out", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);
    const matched = rows.events.filter(
      ({ night }) =>
        Temporal.PlainDate.compare(night, START) >= 0 &&
        Temporal.PlainDate.compare(night, LAST) <= 0,
    );

    const { result } = ran(
      await queries.run(
        parsed({
          dataset: "events",
          breakdowns: ["hour_of_night"],
          havings: [{ calculate_op: "COUNT", op: ">", value: 1 }],
          limit: 1,
        }),
        never(),
      ),
    );

    expect(result.truncated).toBe(true);
    expect(result.totals).toEqual([matched.length]);
  });

  test("returns totals when a having leaves out the only group of a query without breakdowns", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);

    const { result } = ran(
      await queries.run(
        parsed({
          dataset: "nights",
          havings: [{ calculate_op: "COUNT", op: ">", value: 1000 }],
        }),
        never(),
      ),
    );

    expect(result.groups).toEqual([]);
    expect(result.totals).toEqual([3]);
  });

  test("computes a percentile total over all matched rows, in display units", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);
    const clauses = { dataset: "samples", calculations: [{ op: "P95", column: "leak" }] };

    const grouped = ran(
      await queries.run(parsed({ ...clauses, breakdowns: ["hour_of_night"] }), never()),
    ).result;
    const whole = ran(await queries.run(parsed(clauses), never())).result;

    expect(whole.totals).toEqual(whole.groups[0]?.totals);
    expect(grouped.totals).toEqual(whole.totals);
  });

  test("records the query's shape on its span and keeps a filter's value out of spans and logs", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);
    spans.reset();
    lines.length = 0;

    await queries.run(
      parsed({
        dataset: "samples",
        where: { column: "leak", op: ">", value: 987_654.321 },
        granularity: "1h",
      }),
      never(),
    );

    const [span] = spans.getFinishedSpans().filter(({ name }) => name === "QueryService.run");
    expect(span?.attributes).toEqual({
      "db.client.connection.pool.name": "api",
      "airway.query.dataset": "samples",
      "airway.query.nights": 3,
      "airway.query.filters": 1,
      "airway.query.breakdowns": 0,
      "airway.query.calculations": 1,
      "airway.query.havings": 0,
      "airway.query.orders": 0,
      "airway.query.granularity": "1h",
      "airway.query.groups": 1,
      "airway.query.series_rows": 0,
      "airway.query.truncated": false,
      "airway.derived_version": DERIVED_VERSION,
    });
    expect(
      JSON.stringify(spans.getFinishedSpans().map(({ attributes }) => attributes)),
    ).not.toMatch(/987/v);
    expect(lines.join("")).not.toMatch(/987/v);
  });
});

describe("QueryService.listRows", { timeout: 30_000 }, () => {
  test("lists the first 01:00 hour of a fall-back night without the second 01:00's rows", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);
    const spec = parsed({
      dataset: "samples",
      nights: { from: fallBack.toString(), to: fallBack.toString() },
      breakdowns: ["hour_of_night"],
      granularity: "1h",
    });
    const { result } = ran(await queries.run(spec, never()));
    const one = result.groups.find(({ breakdowns: [hour] }) => hour === 1);
    const [first, second] = (result.series?.rows ?? [])
      .filter(({ group }) => group === one?.rank)
      .flatMap(({ bucket }) => (bucket instanceof Temporal.Instant ? [bucket] : []));

    const { rows, truncated } = ran(
      await queries.listRows({ spec, bucket: first, breakdowns: [1] }, never()),
    ).result;

    expect(first?.until(second ?? first).total("hours")).toBe(1);
    expect(truncated).toBe(true);
    expect(rows).toHaveLength(100);
    expect(
      rows.every(
        ({ ts }) =>
          ts !== null &&
          Temporal.Instant.compare(ts, first ?? ts) >= 0 &&
          Temporal.Instant.compare(ts, second ?? ts) < 0,
      ),
    ).toBe(true);
    expect(rows.every(({ night }) => night.equals(fallBack))).toBe(true);
  });

  test("lists a group's rows from the whole night range when the selection has no bucket", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);
    const spec = parsed({ dataset: "events", breakdowns: ["type"] });
    const [type] = ran(await queries.run(spec, never())).result.groups[0]?.breakdowns ?? [];
    const expected = rows.events.filter(
      (event) => event.type === type && Temporal.PlainDate.compare(event.night, LAST) <= 0,
    );

    const listed = ran(
      await queries.listRows(
        { spec, breakdowns: [typeof type === "string" ? type : null] },
        never(),
      ),
    ).result;
    const typeAt = listed.columns.findIndex(({ key }) => key === "type");

    expect(listed.rows).toHaveLength(Math.min(expected.length, 100));
    expect(listed.truncated).toBe(expected.length > 100);
    expect(listed.rows.every(({ values }) => values[typeAt] === type)).toBe(true);
    expect(listed.rows.map(({ ts }) => ts?.epochMilliseconds)).toEqual(
      listed.rows.map(({ ts }) => ts?.epochMilliseconds).toSorted((a, b) => (a ?? 0) - (b ?? 0)),
    );
  });

  test("returns a null instant for each row of the nights dataset", async ({ databaseUrl }) => {
    const queries = await service(databaseUrl);

    const listed = ran(
      await queries.listRows({ spec: parsed({ dataset: "nights" }), breakdowns: [] }, never()),
    ).result;

    expect(listed.rows.map(({ night, ts }) => [night.toString(), ts])).toEqual([
      ["2030-01-31", null],
      ["2030-02-01", null],
      ["2030-02-02", null],
    ]);
  });
});
