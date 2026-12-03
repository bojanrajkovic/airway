// This file can start an OpenTelemetry SDK because the db project isolates each test file.
import { Writable } from "node:stream";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryService } from "../../src/query/query-service.ts";
import { QueryRunner } from "../../src/query/run.ts";

const { spans } = inMemoryTelemetry();

const ZONE = "America/New_York";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const START = Temporal.PlainDate.from("2030-01-31");
const { nights } = syntheticNights({
  seed: 11,
  nights: 3,
  start: START,
  zone: ZONE,
  cases: [EdgeCaseName.FallBack],
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();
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

let pools: Pools | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

/** Loads the synthetic nights into the file's database once, and returns a service that reads it. */
async function service(databaseUrl: string): Promise<QueryService> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });
  await loading;
  pools ??= createPools({ databaseUrl }, logger);

  return new QueryService(
    new QueryRunner({ db: pools, logger }, "api"),
    () => NOW.toInstant(),
    ZONE,
  );
}

afterAll(async () => {
  await pools?.[Symbol.asyncDispose]();
});

const parsed = (clauses: { dataset: string; [clause: string]: unknown }): QuerySpec =>
  parseSpec({ v: 1, nights: { last: 3 }, ...clauses })._unsafeUnwrap();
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

    const result = (
      await queries.run(parsed({ dataset: "events", breakdowns: ["hour_of_night"] }), never())
    )._unsafeUnwrap();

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

  test("returns a series whose buckets add up to each group's total, in display units", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);

    const { columns, groups, series } = (
      await queries.run(
        parsed({
          dataset: "samples",
          nights: { from: fallBack.toString(), to: fallBack.toString() },
          calculations: [{ op: "COUNT" }, { op: "MAX", column: "leak" }],
          granularity: "night",
        }),
        never(),
      )
    )._unsafeUnwrap();

    // One night has one bucket, so the bucket's values equal the totals.
    expect(columns[1]?.unit?.unit).toBe("L/min");
    expect(series?.granularity).toBe("night");
    expect(series?.rows).toEqual([{ group: 1, bucket: fallBack, values: groups[0]?.totals }]);
  });

  test("marks the result truncated when the query has more groups than the limit", async ({
    databaseUrl,
  }) => {
    const queries = await service(databaseUrl);

    const { groups, truncated } = (
      await queries.run(
        parsed({ dataset: "events", breakdowns: ["hour_of_night"], limit: 1 }),
        never(),
      )
    )._unsafeUnwrap();

    expect(groups).toHaveLength(1);
    expect(truncated).toBe(true);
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
        filters: [{ column: "leak", op: ">", value: 987_654.321 }],
        granularity: "1h",
      }),
      never(),
    );

    const [span] = spans.getFinishedSpans().filter(({ name }) => name === "query.run");
    expect(span?.attributes).toEqual({
      "airway.query.pool": "api",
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
    });
    expect(
      JSON.stringify(spans.getFinishedSpans().map(({ attributes }) => attributes)),
    ).not.toMatch(/987/v);
    expect(lines.join("")).not.toMatch(/987/v);
  });
});
