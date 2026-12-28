import type { Cell, SeriesRow } from "@airway/contract/api/query";
import { spec as anySpec } from "@airway/contract/query/arbitrary";
import { querySpec, type QuerySpec } from "@airway/contract/query/spec";
import type { DerivedRows } from "@airway/derived/rows";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { loadDerived } from "@airway/synthetic/load";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import * as fc from "fast-check";
import { afterAll, describe, expect } from "vitest";
import type { DbModule } from "../../src/db/module.ts";
import type { QueryRunner } from "../../src/db/run.ts";
import { compile } from "../../src/query/compile.ts";
import { classifyGroups, toSeriesRows } from "../../src/query/result.ts";
import { toDisplayRows } from "../../src/query/units.ts";
import { testDb } from "../support/core.ts";
import { ran } from "../support/run.ts";

const ZONE = "America/New_York";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
// Five nights that start on a Thursday cross a month boundary and a Monday. The two DST nights
// come after those five.
const START = Temporal.PlainDate.from("2030-01-31");
const { nights } = generateSyntheticNights({
  seed: 11,
  nights: 5,
  start: START,
  zone: ZONE,
  cases: [EdgeCaseName.FallBack, EdgeCaseName.SpringForward],
});
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt });
const OPTIONS = {
  zone: ZONE,
  nights: { from: START, to: nights.at(-1)?.night ?? START },
};
const [fallBack, springForward] = nights.slice(5).map(({ night }) => night);

type Loaded = { runner: QueryRunner; db: DbModule; rows: DerivedRows };

let db: DbModule | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

/**
 * Loads the synthetic nights into this test file's database once, and returns a runner that queries
 * that database.
 */
async function loaded(databaseUrl: string): Promise<Loaded> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });
  await loading;
  db ??= testDb(databaseUrl);

  return { runner: db.getRunner("api"), db, rows };
}

afterAll(async () => {
  await db?.[Symbol.asyncDispose]();
});

/** Runs a compiled query's groups statement and returns its rows in display units. */
async function totalsOf(
  runner: QueryRunner,
  { groups, columns }: ReturnType<typeof compile>,
): Promise<Cell[][]> {
  const outcome = await runner.run([groups], new AbortController().signal);

  return toDisplayRows(ran(outcome).results[0].rows, columns);
}

type Clauses = { dataset: string; [clause: string]: unknown };

const parsed = (clauses: Clauses): QuerySpec =>
  querySpec.parse({ v: 2, nights: { last: 1 }, ...clauses });
const compiled = (clauses: Clauses) => compile(parsed(clauses), OPTIONS);

/** Runs a spec's groups statement and returns its groups in display units. */
async function groupsOf(runner: QueryRunner, clauses: Clauses) {
  const spec = parsed(clauses);

  return classifyGroups(await totalsOf(runner, compile(spec, OPTIONS)), {
    breakdowns: spec.breakdowns.length,
    limit: spec.limit,
  });
}

/**
 * Compiles a spec for `range` and runs both statements in one transaction. Returns the groups and
 * the series rows.
 */
async function resultOf(runner: QueryRunner, clauses: Clauses, range = OPTIONS.nights) {
  const spec = parsed(clauses);
  const { groups: statement, series } = compile(spec, { zone: ZONE, nights: range });
  const outcome = await runner.run(
    [statement, series?.statement ?? { text: "select 1 where false" }],
    new AbortController().signal,
  );
  const [groups, buckets] = ran(outcome).results;

  return {
    ...classifyGroups(groups.rows, { breakdowns: spec.breakdowns.length, limit: spec.limit }),
    series: toSeriesRows(buckets.rows),
  };
}

/** Returns each bucket's hour on the home zone's clock, in the series' order. */
const hoursOf = (series: readonly SeriesRow[]): number[] =>
  series.flatMap(({ bucket }) =>
    bucket instanceof Temporal.Instant ? [bucket.toZonedDateTimeISO(ZONE).hour] : [],
  );

/** Returns the percentile that Postgres's percentile_cont computes, which interpolates linearly. */
function percentile(values: readonly number[], fraction: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  const rank = fraction * (sorted.length - 1);
  const below = sorted[Math.floor(rank)] ?? Number.NaN;
  const above = sorted[Math.ceil(rank)] ?? Number.NaN;

  return below + (above - below) * (rank - Math.floor(rank));
}

// Loading the nights can take longer than Vitest's default timeout.
describe("compile, on synthetic nights", { timeout: 30_000 }, () => {
  test("counts the events of the night range", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);

    expect(await totalsOf(runner, compiled({ dataset: "events" }))).toEqual([[rows.events.length]]);
  });

  test("returns the 95th percentile of leak in L/min", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const leaks = rows.samples.flatMap(({ signals }) =>
      typeof signals["leak"] === "number" ? [signals["leak"]] : [],
    );

    const [[p95] = []] = await totalsOf(
      runner,
      compiled({ dataset: "samples", calculations: [{ op: "P95", column: "leak" }] }),
    );

    expect(leaks.length).toBeGreaterThan(0);
    expect(p95).toBeCloseTo(percentile(leaks, 0.95) * 60, 6);
  });

  test("returns each of two percentiles of leak when they share one aggregate", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const leaks = rows.samples.flatMap(({ signals }) =>
      typeof signals["leak"] === "number" ? [signals["leak"]] : [],
    );

    const [[p95, p50] = []] = await totalsOf(
      runner,
      compiled({
        dataset: "samples",
        calculations: [
          { op: "P95", column: "leak" },
          { op: "P50", column: "leak" },
        ],
      }),
    );

    expect(p95).toBeCloseTo(percentile(leaks, 0.95) * 60, 6);
    expect(p50).toBeCloseTo(percentile(leaks, 0.5) * 60, 6);
  });

  test("filters leak by a value in L/min", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const above = rows.samples.filter(
      ({ signals }) => typeof signals["leak"] === "number" && signals["leak"] > 0.1,
    );

    expect(
      await totalsOf(
        runner,
        compiled({ dataset: "samples", where: { column: "leak", op: ">", value: 6 } }),
      ),
    ).toEqual([[above.length]]);
  });

  test("matches the events with no duration when a filter uses != or not-in", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const untimed = rows.events.filter(({ duration }) => duration === null).length;
    const timed = rows.events.find(({ duration }) => duration !== null)?.duration ?? 0;
    const others = rows.events.filter(({ duration }) => duration !== timed).length;
    const session = rows.events.find((event) => event.session !== null)?.session ?? 1;

    expect(untimed).toBeGreaterThan(0);
    expect(
      await totalsOf(
        runner,
        compiled({ dataset: "events", where: { column: "duration", op: "!=", value: timed } }),
      ),
    ).toEqual([[others]]);
    expect(
      await totalsOf(
        runner,
        compiled({
          dataset: "events",
          where: { column: "session", op: "not-in", value: [session] },
        }),
      ),
    ).toEqual([[rows.events.filter((event) => event.session !== session).length]]);
  });

  test("matches the rows that pass a condition with three levels", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const [first, second] = [...new Set(rows.events.map(({ session }) => session))].filter(
      (session) => session !== null,
    );
    const hourOf = ({ ts }: (typeof rows.events)[number]): number =>
      ts.toZonedDateTimeISO(ZONE).hour;
    const matching = rows.events.filter(
      (event) =>
        event.duration !== null &&
        (event.session === first || (event.session === second && hourOf(event) !== 2)),
    ).length;

    expect(matching).toBeGreaterThan(0);
    expect(
      await totalsOf(
        runner,
        compiled({
          dataset: "events",
          where: {
            and: [
              { column: "duration", op: "exists" },
              {
                or: [
                  { column: "session", op: "=", value: first },
                  {
                    and: [
                      { column: "session", op: "=", value: second },
                      { column: "hour_of_night", op: "!=", value: 2 },
                    ],
                  },
                ],
              },
            ],
          },
        }),
      ),
    ).toEqual([[matching]]);
  });

  test("filters by the hour in the home zone", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const atTwo = rows.events.filter(({ ts }) => ts.toZonedDateTimeISO(ZONE).hour === 2).length;

    expect(
      await totalsOf(
        runner,
        compiled({ dataset: "events", where: { column: "hour_of_night", op: "=", value: 2 } }),
      ),
    ).toEqual([[atTwo]]);
  });

  test("ranks event types by count and marks the result truncated past the limit", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const counts = Map.groupBy(rows.events, ({ type }) => type);
    const ranked = [...counts]
      .map(([type, events]): [string, number] => [type, events.length])
      .toSorted(([a, x], [b, y]) => (x === y ? a.localeCompare(b) : y - x));
    const limit = ranked.length - 1;

    const { groups, truncated } = await groupsOf(runner, {
      dataset: "events",
      breakdowns: ["type"],
      limit,
    });

    expect(limit).toBeGreaterThan(0);
    expect(truncated).toBe(true);
    expect(groups).toEqual(
      ranked
        .slice(0, limit)
        .map(([type, count], index) => ({ rank: index + 1, breakdowns: [type], totals: [count] })),
    );
  });

  test("keeps the sessions whose 95th percentile of leak passes a having in L/min", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const bySession = Map.groupBy(
      rows.samples,
      ({ night, session }) => `${night.toString()} ${session.toFixed(0)}`,
    );
    const p95s = [...bySession.values()].map(
      (samples) =>
        percentile(
          samples.flatMap(({ signals }) =>
            typeof signals["leak"] === "number" ? [signals["leak"]] : [],
          ),
          0.95,
        ) * 60,
    );
    // The threshold is between two sessions' values, so rounding can't change which sessions pass.
    const distinct = [...new Set(p95s.map((value) => Math.round(value * 1e6) / 1e6))].toSorted(
      (a, b) => a - b,
    );
    const threshold = ((distinct[0] ?? 0) + (distinct[1] ?? 0)) / 2;

    const { groups } = await groupsOf(runner, {
      dataset: "samples",
      calculations: [{ op: "P95", column: "leak" }],
      breakdowns: ["night", "session"],
      havings: [{ calculate_op: "P95", column: "leak", op: ">", value: threshold }],
      limit: 1000,
    });

    expect(distinct.length).toBeGreaterThan(1);
    expect(groups.length).toBe(p95s.filter((value) => value > threshold).length);
    expect(groups.every(({ totals: [p95] }) => typeof p95 === "number" && p95 > threshold)).toBe(
      true,
    );
  });

  test("ranks a group with an empty total last", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const untimed = new Set(
      rows.events.filter(({ duration }) => duration === null).map(({ type }) => type),
    );

    const { groups } = await groupsOf(runner, {
      dataset: "events",
      calculations: [{ op: "P95", column: "duration" }],
      breakdowns: ["type"],
    });
    const empty = groups.map(({ totals: [p95] }) => p95 === null);

    expect(untimed.size).toBeGreaterThan(0);
    expect(empty.filter(Boolean).length).toBe(untimed.size);
    expect(empty.indexOf(true)).toBe(groups.length - untimed.size);
  });

  test("returns an empty list of groups when a having removes the only group", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);

    const { groups } = await groupsOf(runner, {
      dataset: "events",
      havings: [{ calculate_op: "COUNT", op: "<", value: 0 }],
    });

    expect(groups).toEqual([]);
  });

  test("puts the events with no session in their own group", async ({ databaseUrl }) => {
    const { runner, db } = await loaded(databaseUrl);
    const night = OPTIONS.nights.from.toString();
    const lone = ["2030-06-01T12:00:00Z", "hypopnea", "resmed", false];

    // Every synthetic event has a session, so this test adds one event that has none.
    await db.write.pool.query(
      "insert into derived.events (night, ts, type, source, outside_mask_on) values ($1, $2, $3, $4, $5)",
      [night, ...lone],
    );

    try {
      const { groups } = await groupsOf(runner, {
        dataset: "events",
        breakdowns: ["session"],
        orders: [{ column: "session", order: "ascending" }],
      });

      expect(groups.at(-1)).toMatchObject({ breakdowns: [null], totals: [1] });
    } finally {
      await db.write.pool.query("delete from derived.events where session is null");
    }
  });

  test("runs generated specs of every dataset without a SQL error", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);

    for (const spec of await fc.sample(anySpec, { seed: 23, numRuns: 60 })) {
      const { groups, series } = compile(spec, OPTIONS);
      const result = await runner.run(
        series === undefined ? [groups] : [groups, series.statement],
        new AbortController().signal,
      );

      expect(result.kind, JSON.stringify([spec, result])).toBe("ran");
    }
  });
});

describe("compile's series, on synthetic nights", { timeout: 30_000 }, () => {
  test("covers only the groups within the limit, and each group's buckets add up to its total", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const types = new Set(rows.events.map(({ type }) => type)).size;

    const { groups, series, truncated } = await resultOf(runner, {
      dataset: "events",
      breakdowns: ["type"],
      limit: types - 1,
      granularity: "night",
    });
    const sums = Map.groupBy(series, ({ group }) => group);

    expect(truncated).toBe(true);
    expect([...sums.keys()]).toEqual(groups.map(({ rank }) => rank));
    expect(
      groups.map(({ rank }) =>
        (sums.get(rank) ?? []).reduce((sum, { values: [count] }) => sum + Number(count), 0),
      ),
    ).toEqual(groups.map(({ totals: [count] }) => count));
  });

  test("keeps the two 01:00 hours of a fall-back night as two buckets", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const night = fallBack ?? START;

    const { series } = await resultOf(
      runner,
      { dataset: "samples", granularity: "1h" },
      { from: night, to: night },
    );

    expect(hoursOf(series).filter((hour) => hour === 1)).toEqual([1, 1]);
    expect(new Set(series.map(({ bucket }) => bucket.toString())).size).toBe(series.length);
  });

  test("goes from the 01:00 bucket to the 03:00 bucket on a spring-forward night", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const night = springForward ?? START;

    const { series } = await resultOf(
      runner,
      { dataset: "samples", granularity: "1h" },
      { from: night, to: night },
    );
    const hours = hoursOf(series);

    expect(hours).toContain(1);
    expect(hours).toContain(3);
    expect(hours).not.toContain(2);
  });

  test("starts a week on Monday across a month boundary, and a month on its first day", async ({
    databaseUrl,
  }) => {
    const { runner } = await loaded(databaseUrl);
    const range = { from: START, to: START.add({ days: 4 }) };
    const bucketsOf = async (granularity: string): Promise<[string, unknown][]> => {
      const { series } = await resultOf(runner, { dataset: "nights", granularity }, range);

      return series.map(({ bucket, values: [count] }) => [bucket.toString(), count]);
    };

    expect(await bucketsOf("week")).toEqual([
      ["2030-01-28", 4],
      ["2030-02-04", 1],
    ]);
    expect(await bucketsOf("month")).toEqual([
      ["2030-01-01", 1],
      ["2030-02-01", 4],
    ]);
  });

  test("returns an empty series when a having removes the only group", async ({ databaseUrl }) => {
    const { runner } = await loaded(databaseUrl);
    const seriesWith = async (value: number): Promise<number> => {
      const { series } = await resultOf(runner, {
        dataset: "events",
        havings: [{ calculate_op: "COUNT", op: ">", value }],
        granularity: "night",
      });

      return series.length;
    };

    expect(await seriesWith(0)).toBeGreaterThan(0);
    expect(await seriesWith(rows.events.length)).toBe(0);
  });
});
