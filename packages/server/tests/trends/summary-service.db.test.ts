import { SummaryStep, type SummaryBucket } from "@airway/contract/api/summary";
import type { SettingsChangeRow } from "@airway/contract/derived/rows";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryRunner } from "../../src/query/run.ts";
import { SummaryService } from "../../src/trends/summary-service.ts";

const ZONE = "America/New_York";
const date = (text: string): Temporal.PlainDate => Temporal.PlainDate.from(text);
// Nine nights from a Monday fill one week and the first two nights of the next.
const MONDAY = date("2030-01-07");
const NEXT_MONDAY = date("2030-01-14");
const LAST = date("2030-01-15");
const { nights } = syntheticNights({
  seed: 29,
  nights: 9,
  start: MONDAY,
  zone: ZONE,
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
})._unsafeUnwrap();
// STR.edf records use for this day. Its detail files were never imported.
const USED_ONLY = date("2030-01-16");
const change = (night: string, setting: string): SettingsChangeRow => ({
  night: date(night),
  setting,
  old_value: 4,
  new_value: 5,
});
const loaded = {
  ...rows,
  daily_usage: [...rows.daily_usage, { day: USED_ONLY, usage: 300 }],
  settings_changes: [
    change("2030-01-08", "min_pressure"),
    change("2030-01-10", "min_pressure"),
    change("2030-01-10", "epr_level"),
    change("2030-01-12", "ramp_time"),
  ],
};

const logger = pino({ level: "silent" });
let pools: Pools | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

const HOME = { zone: ZONE, cutoff: Temporal.PlainTime.from("15:00") };

async function service(databaseUrl: string, now = "2030-01-16T12:00:00Z"): Promise<SummaryService> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, loaded, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
  });
  await loading;
  pools ??= createPools({ databaseUrl }, logger);

  return new SummaryService(new QueryRunner({ db: pools, logger }, "api"), {
    publicUrl: new URL("https://airway.example.test"),
    clock: () => Temporal.Instant.from(now),
    home: HOME,
  });
}

afterAll(async () => {
  await pools?.[Symbol.asyncDispose]();
});

async function weeks(databaseUrl: string, to: Temporal.PlainDate): Promise<SummaryBucket[]> {
  const summary = await service(databaseUrl);
  const result = await summary.range(
    { from: MONDAY, to, step: SummaryStep.Week },
    new AbortController().signal,
  );

  return result._unsafeUnwrap().buckets;
}

const inFirstWeek = rows.nights.filter(
  ({ night }) => Temporal.PlainDate.compare(night, NEXT_MONDAY) < 0,
);

// Loading the nights can take longer than Vitest's default timeout.
describe("SummaryService.range", { timeout: 30_000 }, () => {
  test("a week's AHI is its total events over its total hours", async ({ databaseUrl }) => {
    const [week] = await weeks(databaseUrl, LAST);
    const scored = inFirstWeek.flatMap(({ signals: { ahi, usage } }) =>
      typeof ahi === "number" && typeof usage === "number" ? [{ ahi, usage }] : [],
    );
    const events = scored.reduce((total, { ahi, usage }) => total + ahi * usage, 0);
    const time = scored.reduce((total, { usage }) => total + usage, 0);

    expect(scored.length).toBeGreaterThan(1);
    expect(week?.values["ahi"]).toBeCloseTo(events / time);
    expect(week?.summarizedNights).toBe(inFirstWeek.length);
  });

  test("a week's leak P95 is the median of its nights' leak P95 values, in L/min", async ({
    databaseUrl,
  }) => {
    const [week] = await weeks(databaseUrl, LAST);
    const sorted = inFirstWeek
      .flatMap(({ signals: { leak_p95 } }) => leak_p95 ?? [])
      .toSorted((a, b) => a - b);
    const middle = [
      sorted[Math.ceil(sorted.length / 2) - 1],
      sorted[Math.floor(sorted.length / 2)],
    ];

    expect(week?.values["leak_p95"]).toBeCloseTo(((middle[0] ?? 0) + (middle[1] ?? 0)) * 30);
  });

  test("a whole week and a cut week each report the percentiles of their own nights' samples", async ({
    databaseUrl,
  }) => {
    const [whole, cut] = await weeks(databaseUrl, LAST);
    const [stored, computed] = await withClient(databaseUrl, async (client) => {
      const first = await client.query<{ p95: number }>(
        `select p95 * 60 as p95 from derived.period_percentiles
         where period = 'week' and period_start = '2030-01-07' and signal = 'leak'`,
      );
      const second = await client.query<{ p95: number }>(
        `select percentile_cont(0.95) within group (order by leak) * 60 as p95
         from derived.samples where night between '2030-01-14' and '2030-01-15'`,
      );

      return [first.rows[0]?.p95, second.rows[0]?.p95];
    });

    expect(stored).toBeGreaterThan(0);
    expect(whole?.samplePercentiles?.leak.p95).toBeCloseTo(stored ?? Number.NaN);
    expect(cut?.samplePercentiles?.leak.p95).toBeCloseTo(computed ?? Number.NaN);
    expect(cut?.nights).toBe(2);
  });

  test("a used night with no imported files counts as used and isn't summarized", async ({
    databaseUrl,
  }) => {
    const [, second] = await weeks(databaseUrl, date("2030-01-20"));
    const summarized = rows.nights.length - inFirstWeek.length;
    const used = loaded.daily_usage.filter(
      ({ day, usage }) => usage > 0 && Temporal.PlainDate.compare(day, NEXT_MONDAY) >= 0,
    ).length;

    expect(second).toMatchObject({ nights: 7, usedNights: used, summarizedNights: summarized });
    expect(used).toBe(summarized + 1);
  });

  test("returns an absolute link to the trends page", async ({ databaseUrl }) => {
    const summary = await service(databaseUrl);
    const result = await summary.range(
      { from: MONDAY, to: LAST, step: SummaryStep.Night },
      new AbortController().signal,
    );

    expect(result._unsafeUnwrap().link).toBe(
      "https://airway.example.test/trends/night/2030-01-07/2030-01-15",
    );
    expect(result._unsafeUnwrap().buckets).toHaveLength(9);
    expect(result._unsafeUnwrap().buckets[0]?.samplePercentiles).toBeNull();
  });
});

describe("SummaryService.lastNight", { timeout: 30_000 }, () => {
  test("returns the night's values in display units once its files are imported", async ({
    databaseUrl,
  }) => {
    // At noon on the 16th in New York, last night is the 15th.
    const summary = await service(databaseUrl, "2030-01-16T17:00:00Z");
    const row = rows.nights.find(({ night }) => night.equals(LAST));

    const result = (await summary.lastNight(new AbortController().signal))._unsafeUnwrap();

    expect(result).toMatchObject({ night: LAST, status: "arrived", arrivedAt: row?.arrived_at });
    expect(result.status === "arrived" ? result.values["leak_p95"] : null).toBeCloseTo(
      (row?.signals["leak_p95"] ?? Number.NaN) * 60,
    );
  });

  test("returns a missing status for a used night with no files after the cutoff", async ({
    databaseUrl,
  }) => {
    const summary = await service(databaseUrl, "2030-01-17T21:00:00Z");

    const result = (await summary.lastNight(new AbortController().signal))._unsafeUnwrap();

    expect(result).toEqual({
      night: USED_ONLY,
      status: "missing",
      deadline: USED_ONLY.add({ days: 1 })
        .toZonedDateTime({ timeZone: ZONE, plainTime: "15:00" })
        .toInstant(),
    });
  });
});

describe("SummaryService.settingsChanges", { timeout: 30_000 }, () => {
  test("lists the changes inside the range by night and then by setting", async ({
    databaseUrl,
  }) => {
    const summary = await service(databaseUrl);

    const changes = await summary.settingsChanges(
      { from: date("2030-01-09"), to: date("2030-01-12") },
      new AbortController().signal,
    );

    expect(
      changes._unsafeUnwrap().map(({ night, setting }) => `${night.toString()} ${setting}`),
    ).toEqual(["2030-01-10 epr_level", "2030-01-10 min_pressure", "2030-01-12 ramp_time"]);
    expect(changes._unsafeUnwrap()[0]).toMatchObject({ oldValue: 4, newValue: 5 });
  });
});
