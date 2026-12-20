import type { Cell, SeriesRow } from "@airway/contract/api/query";
import type { DerivedRows } from "@airway/contract/derived/rows";
import { spec as anySpec } from "@airway/contract/query/arbitrary";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import * as fc from "fast-check";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { compile, type Compiled } from "../../src/query/compile.ts";
import { runStatements } from "../../src/query/run.ts";
import { classifyGroups, toSeriesRows, type Groups } from "../../src/query/result.ts";
import { toDisplayRows } from "../../src/query/units.ts";
import type { AppContext } from "../../src/runtime/context.ts";
import { testContext } from "../support/context.ts";

const ZONE = "America/New_York";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
// Five nights that start on a Thursday cross a month boundary and a Monday. The two DST nights
// come after those five.
const START = Temporal.PlainDate.from("2030-01-31");
const { nights } = syntheticNights({
  seed: 11,
  nights: 5,
  start: START,
  zone: ZONE,
  cases: [EdgeCaseName.FallBack, EdgeCaseName.SpringForward],
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();
const OPTIONS = {
  zone: ZONE,
  nights: { from: START, to: nights.at(-1)?.night ?? START },
};
const [fallBack, springForward] = nights.slice(5).map(({ night }) => night);

type Loaded = { ctx: AppContext; rows: DerivedRows };

let pools: Pools | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

/** Loads the synthetic nights into the file's database once, and returns a context that reads it. */
async function loaded(databaseUrl: string): Promise<Loaded> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });
  await loading;
  pools ??= createPools({ databaseUrl }, pino({ level: "silent" }));

  return { ctx: testContext({ db: pools }), rows };
}

afterAll(async () => {
  await pools?.[Symbol.asyncDispose]();
});

/** Runs a compiled query's totals statement and returns its rows in display units. */
async function totalsOf(ctx: AppContext, { totals, columns }: Compiled): Promise<Cell[][]> {
  const results = await runStatements(ctx, {
    pool: "api",
    statements: [totals],
    signal: new AbortController().signal,
  });

  return toDisplayRows(results._unsafeUnwrap()[0].rows, columns);
}

type Clauses = { dataset: string; [clause: string]: unknown };

const parsed = (clauses: Clauses): QuerySpec =>
  parseSpec({ v: 1, nights: { last: 1 }, ...clauses })._unsafeUnwrap();
const compiled = (clauses: Clauses): Compiled => compile(parsed(clauses), OPTIONS);

/** Runs a spec's totals statement and returns its groups in display units. */
async function groupsOf(ctx: AppContext, clauses: Clauses): Promise<Groups> {
  const spec = parsed(clauses);

  return classifyGroups(await totalsOf(ctx, compile(spec, OPTIONS)), {
    breakdowns: spec.breakdowns.length,
    limit: spec.limit,
  });
}

type GroupsAndSeries = Groups & { series: SeriesRow[] };

/**
 * Compiles a spec for `range` and runs both statements in one transaction. Returns the groups and
 * the series rows.
 */
async function resultOf(
  ctx: AppContext,
  clauses: Clauses,
  range = OPTIONS.nights,
): Promise<GroupsAndSeries> {
  const spec = parsed(clauses);
  const { totals, series } = compile(spec, { zone: ZONE, nights: range });
  const results = await runStatements(ctx, {
    pool: "api",
    statements: [totals, series?.statement ?? { text: "select 1 where false" }],
    signal: new AbortController().signal,
  });
  const [groups, buckets] = results._unsafeUnwrap();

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
    const { ctx } = await loaded(databaseUrl);

    expect(await totalsOf(ctx, compiled({ dataset: "events" }))).toEqual([[rows.events.length]]);
  });

  test("returns the 95th percentile of leak in L/min", async ({ databaseUrl }) => {
    const { ctx } = await loaded(databaseUrl);
    const leaks = rows.samples.flatMap(({ signals }) =>
      typeof signals["leak"] === "number" ? [signals["leak"]] : [],
    );

    const [[p95] = []] = await totalsOf(
      ctx,
      compiled({ dataset: "samples", calculations: [{ op: "P95", column: "leak" }] }),
    );

    expect(leaks.length).toBeGreaterThan(0);
    expect(p95).toBeCloseTo(percentile(leaks, 0.95) * 60, 6);
  });

  test("returns each of two percentiles of leak when they share one aggregate", async ({
    databaseUrl,
  }) => {
    const { ctx } = await loaded(databaseUrl);
    const leaks = rows.samples.flatMap(({ signals }) =>
      typeof signals["leak"] === "number" ? [signals["leak"]] : [],
    );

    const [[p95, p50] = []] = await totalsOf(
      ctx,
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
    const { ctx } = await loaded(databaseUrl);
    const above = rows.samples.filter(
      ({ signals }) => typeof signals["leak"] === "number" && signals["leak"] > 0.1,
    );

    expect(
      await totalsOf(
        ctx,
        compiled({ dataset: "samples", filters: [{ column: "leak", op: ">", value: 6 }] }),
      ),
    ).toEqual([[above.length]]);
  });

  test("matches the events with no duration when a filter uses != or not-in", async ({
    databaseUrl,
  }) => {
    const { ctx } = await loaded(databaseUrl);
    const untimed = rows.events.filter(({ duration }) => duration === null).length;
    const timed = rows.events.find(({ duration }) => duration !== null)?.duration ?? 0;
    const others = rows.events.filter(({ duration }) => duration !== timed).length;
    const session = rows.events.find((event) => event.session !== null)?.session ?? 1;

    expect(untimed).toBeGreaterThan(0);
    expect(
      await totalsOf(
        ctx,
        compiled({ dataset: "events", filters: [{ column: "duration", op: "!=", value: timed }] }),
      ),
    ).toEqual([[others]]);
    expect(
      await totalsOf(
        ctx,
        compiled({
          dataset: "events",
          filters: [{ column: "session", op: "not-in", value: [session] }],
        }),
      ),
    ).toEqual([[rows.events.filter((event) => event.session !== session).length]]);
  });

  test("filters by the hour in the home zone", async ({ databaseUrl }) => {
    const { ctx } = await loaded(databaseUrl);
    const atTwo = rows.events.filter(({ ts }) => ts.toZonedDateTimeISO(ZONE).hour === 2).length;

    expect(
      await totalsOf(
        ctx,
        compiled({ dataset: "events", filters: [{ column: "hour_of_night", op: "=", value: 2 }] }),
      ),
    ).toEqual([[atTwo]]);
  });

  test("ranks event types by count and marks the result truncated past the limit", async ({
    databaseUrl,
  }) => {
    const { ctx } = await loaded(databaseUrl);
    const counts = Map.groupBy(rows.events, ({ type }) => type);
    const ranked = [...counts]
      .map(([type, events]): [string, number] => [type, events.length])
      .toSorted(([a, x], [b, y]) => (x === y ? a.localeCompare(b) : y - x));
    const limit = ranked.length - 1;

    const { groups, truncated } = await groupsOf(ctx, {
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
    const { ctx } = await loaded(databaseUrl);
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

    const { groups } = await groupsOf(ctx, {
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
    const { ctx } = await loaded(databaseUrl);
    const untimed = new Set(
      rows.events.filter(({ duration }) => duration === null).map(({ type }) => type),
    );

    const { groups } = await groupsOf(ctx, {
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
    const { ctx } = await loaded(databaseUrl);

    const { groups } = await groupsOf(ctx, {
      dataset: "events",
      havings: [{ calculate_op: "COUNT", op: "<", value: 0 }],
    });

    expect(groups).toEqual([]);
  });

  test("puts the events with no session in their own group", async ({ databaseUrl }) => {
    const { ctx } = await loaded(databaseUrl);
    const night = OPTIONS.nights.from.toString();
    const lone = ["2030-06-01T12:00:00Z", "hypopnea", "resmed", false];

    // Every synthetic event has a session, so this test adds one event that has none.
    await ctx.db.write.pool.query(
      "insert into derived.events (night, ts, type, source, outside_mask_on) values ($1, $2, $3, $4, $5)",
      [night, ...lone],
    );

    try {
      const { groups } = await groupsOf(ctx, {
        dataset: "events",
        breakdowns: ["session"],
        orders: [{ column: "session", order: "ascending" }],
      });

      expect(groups.at(-1)).toMatchObject({ breakdowns: [null], totals: [1] });
    } finally {
      await ctx.db.write.pool.query("delete from derived.events where session is null");
    }
  });

  test("runs generated specs of every dataset without a SQL error", async ({ databaseUrl }) => {
    const { ctx } = await loaded(databaseUrl);

    for (const spec of await fc.sample(anySpec, { seed: 23, numRuns: 60 })) {
      const { totals, series } = compile(spec, OPTIONS);
      const result = await runStatements(ctx, {
        pool: "api",
        statements: series === undefined ? [totals] : [totals, series.statement],
        signal: new AbortController().signal,
      });

      expect(result.isOk(), JSON.stringify([spec, result])).toBe(true);
    }
  });
});

describe("compile's series, on synthetic nights", { timeout: 30_000 }, () => {
  test("covers only the groups within the limit, and each group's buckets add up to its total", async ({
    databaseUrl,
  }) => {
    const { ctx } = await loaded(databaseUrl);
    const types = new Set(rows.events.map(({ type }) => type)).size;

    const { groups, series, truncated } = await resultOf(ctx, {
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
    const { ctx } = await loaded(databaseUrl);
    const night = fallBack ?? START;

    const { series } = await resultOf(
      ctx,
      { dataset: "samples", granularity: "1h" },
      { from: night, to: night },
    );

    expect(hoursOf(series).filter((hour) => hour === 1)).toEqual([1, 1]);
    expect(new Set(series.map(({ bucket }) => bucket.toString())).size).toBe(series.length);
  });

  test("goes from the 01:00 bucket to the 03:00 bucket on a spring-forward night", async ({
    databaseUrl,
  }) => {
    const { ctx } = await loaded(databaseUrl);
    const night = springForward ?? START;

    const { series } = await resultOf(
      ctx,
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
    const { ctx } = await loaded(databaseUrl);
    const range = { from: START, to: START.add({ days: 4 }) };
    const bucketsOf = async (granularity: string): Promise<[string, unknown][]> => {
      const { series } = await resultOf(ctx, { dataset: "nights", granularity }, range);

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
    const { ctx } = await loaded(databaseUrl);
    const seriesWith = async (value: number): Promise<number> => {
      const { series } = await resultOf(ctx, {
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
