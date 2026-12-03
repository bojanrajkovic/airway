import type { Cell } from "@airway/contract/api/query";
import type { DerivedRows } from "@airway/contract/derived/rows";
import { spec as anySpec } from "@airway/contract/query/arbitrary";
import { parseSpec } from "@airway/contract/query/spec";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import fc from "fast-check";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { compile, type Compiled } from "../../src/query/compile.ts";
import { runStatements } from "../../src/query/run.ts";
import { toDisplayRows } from "../../src/query/units.ts";
import type { AppContext } from "../../src/runtime/context.ts";
import { testContext } from "../support/context.ts";

const ZONE = "America/New_York";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const { nights } = syntheticNights({ seed: 11, nights: 3, zone: ZONE })._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();
const [first] = nights;
const OPTIONS = {
  zone: ZONE,
  nights: {
    from: first?.night ?? Temporal.PlainDate.from("2030-01-01"),
    to: nights.at(-1)?.night ?? Temporal.PlainDate.from("2030-01-01"),
  },
};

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

const compiled = (clauses: { dataset: string; [clause: string]: unknown }): Compiled =>
  compile(parseSpec({ v: 1, nights: { last: 1 }, ...clauses })._unsafeUnwrap(), OPTIONS);

/** Returns the percentile that Postgres's percentile_cont computes, which interpolates linearly. */
function percentile(values: readonly number[], fraction: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  const rank = fraction * (sorted.length - 1);
  const below = sorted[Math.floor(rank)] ?? Number.NaN;
  const above = sorted[Math.ceil(rank)] ?? Number.NaN;

  return below + (above - below) * (rank - Math.floor(rank));
}

// Loading three nights can take longer than Vitest's default timeout.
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

  test("runs generated specs of every dataset without a SQL error", async ({ databaseUrl }) => {
    const { ctx } = await loaded(databaseUrl);

    for (const spec of fc.sample(anySpec, { seed: 23, numRuns: 60 })) {
      const result = await runStatements(ctx, {
        pool: "api",
        statements: [compile(spec, OPTIONS).totals],
        signal: new AbortController().signal,
      });

      expect(result.isOk(), JSON.stringify([spec, result])).toBe(true);
    }
  });
});
