import { SummaryStep, type SummaryBucket } from "@airway/contract/api/summary";
import { loadDerived } from "@airway/synthetic/load";
import type { SettingsChangeRow } from "@airway/derived/rows";
import { Adjustment } from "@airway/contract/derived/values";
import { buildSummaryRows } from "@airway/derived/nights";
import { RuleSet } from "@airway/contract/profile";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { afterAll, describe, expect } from "vitest";
import type { DbModule } from "../../src/db/module.ts";
import { SummaryService } from "../../src/trends/summary-service.ts";
import { testDb } from "../support/core.ts";
import { ran } from "../support/run.ts";

const ZONE = "America/New_York";
const date = (text: string): Temporal.PlainDate => Temporal.PlainDate.from(text);
// Nine nights from a Monday fill one week and the first two nights of the next.
const MONDAY = date("2030-01-07");
const NEXT_MONDAY = date("2030-01-14");
const LAST = date("2030-01-15");
const { nights } = generateSyntheticNights({
  seed: 29,
  nights: 9,
  start: MONDAY,
  zone: ZONE,
});
const { rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
});
// STR.edf has usage for this day, but the day's detail files were never imported.
const USED_ONLY = date("2030-01-16");
const summaryRows = buildSummaryRows(
  [
    {
      day: USED_ONLY,
      serial: "A",
      used: true,
      maskOn: [540],
      maskOff: [840],
      maskEvents: 2,
      signals: { ...rows.nights[0]?.signals, usage: 300, ahi: 9 },
      settings: {},
    },
  ],
  { zone: ZONE, ruleSetOf: () => RuleSet.Pediatric },
);
const change = (night: string, setting: string): SettingsChangeRow => ({
  night: date(night),
  setting,
  old_value: 4,
  new_value: 5,
});
// `loaded` marks this event, which is on the last night, as excluded.
const excluded = rows.events.find(({ night, duration }) => night.equals(LAST) && duration !== null);
const loaded = {
  ...rows,
  events: rows.events.map((event) =>
    event === excluded ? { ...event, excluded_by: Adjustment.HoseDisconnected } : event,
  ),
  adjustments: [
    { night: LAST, adjustment: Adjustment.HoseDisconnected, events: 1, minutes: 1.5 },
    { night: MONDAY, adjustment: Adjustment.HoseDisconnected, events: 0, minutes: 2 },
  ],
  nights: [...rows.nights, ...summaryRows],
  daily_usage: [...rows.daily_usage, { day: USED_ONLY, usage: 300 }],
  settings_changes: [
    change("2030-01-08", "min_pressure"),
    change("2030-01-10", "min_pressure"),
    change("2030-01-10", "epr_level"),
    change("2030-01-12", "ramp_time"),
  ],
};

let db: DbModule | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

const HOME = { zone: ZONE, cutoff: Temporal.PlainTime.from("15:00") };

async function service(databaseUrl: string, now = "2030-01-16T12:00:00Z"): Promise<SummaryService> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, loaded, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
  });
  await loading;
  db ??= testDb(databaseUrl);

  return new SummaryService(
    db.getRunner("api"),
    new URL("https://airway.example.test"),
    () => Temporal.Instant.from(now),
    HOME,
  );
}

afterAll(async () => {
  await db?.[Symbol.asyncDispose]();
});

async function weeks(databaseUrl: string, to: Temporal.PlainDate): Promise<SummaryBucket[]> {
  const summary = await service(databaseUrl);
  const result = await summary.summarizeRange(
    { from: MONDAY, to, step: SummaryStep.Week },
    new AbortController().signal,
  );

  return ran(result).result.buckets;
}

const inFirstWeek = rows.nights.filter(
  ({ night }) => Temporal.PlainDate.compare(night, NEXT_MONDAY) < 0,
);

// Loading the nights can take longer than Vitest's default timeout.
describe("SummaryService.summarizeRange", { timeout: 30_000 }, () => {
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

  test("a night with only the daily summary counts toward the AHI and not toward the event counts", async ({
    databaseUrl,
  }) => {
    const [, second] = await weeks(databaseUrl, date("2030-01-20"));
    const detailed = rows.nights.filter(
      ({ night }) => Temporal.PlainDate.compare(night, NEXT_MONDAY) >= 0,
    );
    const hypopneas = detailed.reduce((sum, night) => sum + (night.hypopneas ?? 0), 0);
    const all = [...detailed, ...summaryRows].map(({ signals }) => ({
      ahi: signals["ahi"] ?? 0,
      usage: signals["usage"] ?? 0,
    }));
    const events = all.reduce((sum, { ahi, usage }) => sum + ahi * usage, 0);
    const time = all.reduce((sum, { usage }) => sum + usage, 0);
    const used = loaded.daily_usage.filter(
      ({ day, usage }) => usage > 0 && Temporal.PlainDate.compare(day, NEXT_MONDAY) >= 0,
    ).length;

    expect(second).toMatchObject({
      nights: 7,
      usedNights: used,
      summarizedNights: used,
      detailedNights: detailed.length,
    });
    expect(used).toBe(detailed.length + 1);
    expect(second?.values["ahi"]).toBeCloseTo(events / time);
    expect(second?.values["hypopneas"]).toBeCloseTo(hypopneas / detailed.length);
  });

  test("returns an absolute link to the trends page", async ({ databaseUrl }) => {
    const summary = await service(databaseUrl);
    const result = await summary.summarizeRange(
      { from: MONDAY, to: LAST, step: SummaryStep.Night },
      new AbortController().signal,
    );

    expect(ran(result).result.link).toBe(
      "https://airway.example.test/trends/night/2030-01-07/2030-01-15",
    );
    expect(ran(result).result.buckets).toHaveLength(9);
    expect(ran(result).result.buckets[0]?.samplePercentiles).toBeNull();
  });
});

describe("SummaryService.summarizeNight", { timeout: 30_000 }, () => {
  test("returns the night's values in display units once its files are imported", async ({
    databaseUrl,
  }) => {
    // At noon on the 16th in New York, last night is the 15th.
    const summary = await service(databaseUrl, "2030-01-16T17:00:00Z");
    const row = rows.nights.find(({ night }) => night.equals(LAST));

    const { result } = ran(await summary.summarizeNight({}, new AbortController().signal));

    expect(result).toMatchObject({ night: LAST, status: "recorded" });
    expect(result.status === "recorded" ? result.values["leak_p95"] : null).toBeCloseTo(
      (row?.signals["leak_p95"] ?? Number.NaN) * 60,
    );
  });

  test("lists the night's adjustments with the events that each one excluded", async ({
    databaseUrl,
  }) => {
    const summary = await service(databaseUrl, "2030-01-16T17:00:00Z");

    const { result } = ran(await summary.summarizeNight({}, new AbortController().signal));

    expect(excluded).toBeDefined();
    expect(result).toMatchObject({
      adjustments: [
        {
          adjustment: "hose_disconnected",
          minutes: 1.5,
          events: [{ ts: excluded?.ts, type: excluded?.type }],
        },
      ],
    });
  });

  test("returns a missing status after the cutoff for a night with only the daily summary", async ({
    databaseUrl,
  }) => {
    const summary = await service(databaseUrl, "2030-01-17T21:00:00Z");

    const { result } = ran(await summary.summarizeNight({}, new AbortController().signal));

    expect(result).toMatchObject({
      night: USED_ONLY,
      lastNight: USED_ONLY,
      previous: { nights: 9 },
      status: "missing",
      deadline: USED_ONLY.add({ days: 1 })
        .toZonedDateTime({ timeZone: ZONE, plainTime: "15:00" })
        .toInstant(),
    });
  });

  test("returns the machine's figures for an earlier night with only the daily summary", async ({
    databaseUrl,
  }) => {
    const summary = await service(databaseUrl, "2030-01-18T17:00:00Z");

    const { result } = ran(
      await summary.summarizeNight({ night: USED_ONLY }, new AbortController().signal),
    );

    expect(result).toMatchObject({
      night: USED_ONLY,
      lastNight: date("2030-01-17"),
      status: "recorded",
      values: { ahi: 9, usage: 300 },
      adjustments: [],
    });
  });
});

describe("SummaryService.summarizeNight's previous nights", { timeout: 30_000 }, () => {
  test.for([
    ["2030-01-15", 8],
    ["2030-01-07", 0],
    // The first night with data is exactly 30 nights before 2030-02-06, so the count includes it.
    ["2030-02-06", 10],
    ["2030-02-07", 9],
  ] as const)(
    "of the 30 nights before %s, %i have data",
    async ([night, count], { databaseUrl }) => {
      const summary = await service(databaseUrl, "2030-03-01T17:00:00Z");

      const { result } = ran(
        await summary.summarizeNight({ night: date(night) }, new AbortController().signal),
      );

      expect(result.previous.nights).toBe(count);
    },
  );
});

describe("SummaryService.listSettingsChanges", { timeout: 30_000 }, () => {
  test("lists the changes inside the range by night and then by setting", async ({
    databaseUrl,
  }) => {
    const summary = await service(databaseUrl);

    const changes = await summary.listSettingsChanges(
      { from: date("2030-01-09"), to: date("2030-01-12") },
      new AbortController().signal,
    );

    expect(
      ran(changes).result.map(({ night, setting }) => `${night.toString()} ${setting}`),
    ).toEqual(["2030-01-10 epr_level", "2030-01-10 min_pressure", "2030-01-12 ramp_time"]);
    expect(ran(changes).result[0]).toMatchObject({ oldValue: 4, newValue: 5 });
  });
});
