import { Adjustment } from "@airway/contract/derived/values";
import { loadDerived } from "@airway/synthetic/load";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { afterAll, describe, expect } from "vitest";
import type { DbModule } from "../../src/db/module.ts";
import { WaveformService } from "../../src/waveform/waveform-service.ts";
import { testCore, testDb } from "../support/core.ts";
import { ran } from "../support/run.ts";

const ZONE = "America/New_York";
const { nights } = generateSyntheticNights({
  seed: 31,
  nights: 3,
  start: Temporal.PlainDate.from("2030-01-07"),
  zone: ZONE,
});
const { rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
});
// The night with the most events, so their order matters.
const NIGHT = rows.nights
  .map(({ night }) => night)
  .toSorted((a, b) => eventsOf(b).length - eventsOf(a).length)[0];
const FLAGGED = eventsOf(NIGHT)[1];
const loaded = {
  ...rows,
  events: rows.events.map((event) =>
    event === FLAGGED
      ? { ...event, outside_mask_on: true, excluded_by: Adjustment.HoseDisconnected }
      : event,
  ),
  disconnections: rows.sessions.map(({ night, session, ts }) => ({
    night,
    session,
    ts,
    ended_at: ts.add({ seconds: 10 }),
  })),
};

function eventsOf(night: Temporal.PlainDate | undefined): typeof rows.events {
  return rows.events.filter((event) => night !== undefined && event.night.equals(night));
}

const ofNight = <Row extends { night: Temporal.PlainDate; ts: Temporal.Instant }>(
  all: readonly Row[],
): Row[] =>
  all
    .filter(({ night }) => NIGHT !== undefined && night.equals(NIGHT))
    .toSorted((a, b) => Temporal.Instant.compare(a.ts, b.ts));

let db: DbModule | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

async function service(databaseUrl: string): Promise<WaveformService> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, loaded, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
  });
  await loading;
  db ??= testDb(databaseUrl);

  const { folder, config, logger } = testCore();

  return new WaveformService(db.getRunner("api"), folder, config, logger);
}

afterAll(async () => {
  await db?.[Symbol.asyncDispose]();
});

// Loading the nights can take longer than Vitest's default timeout.
describe("WaveformService.getNight", { timeout: 30_000 }, () => {
  test("returns the night's sessions, segments, disconnections, and events in time order", async ({
    databaseUrl,
  }) => {
    const waveform = await service(databaseUrl);
    const night = NIGHT ?? Temporal.PlainDate.from("2030-01-07");
    const outcome = await waveform.getNight({ night }, new AbortController().signal);
    const overview = ran(outcome).result;
    const range = ({
      ts,
      ended_at,
    }: Pick<(typeof rows.sessions)[number], "ts" | "ended_at">): object => ({
      from: ts,
      to: ended_at,
    });

    expect(overview.night).toEqual(night);
    expect(overview.sessions).toEqual(ofNight(rows.sessions).map(range));
    expect(overview.segments).toEqual(ofNight(rows.segments).map(range));
    expect(overview.disconnections).toEqual(ofNight(loaded.disconnections).map(range));
    expect(overview.sessions.length).toBeGreaterThan(0);
    expect(overview.events.length).toBeGreaterThan(2);
    expect(
      overview.events.map((event) => ({
        ...event,
        duration: event.duration?.total("seconds") ?? null,
      })),
    ).toEqual(
      ofNight(loaded.events).map(({ ts, type, duration, outside_mask_on, excluded_by }) => ({
        ts,
        type,
        duration,
        outsideMaskOn: outside_mask_on,
        excludedBy: excluded_by,
      })),
    );
    expect(overview.events.filter(({ outsideMaskOn }) => outsideMaskOn)).toHaveLength(1);
  });

  test("returns not_found for a night that has no data", async ({ databaseUrl }) => {
    const waveform = await service(databaseUrl);
    const outcome = await waveform.getNight(
      { night: Temporal.PlainDate.from("2031-06-01") },
      new AbortController().signal,
    );

    expect(outcome).toEqual({ kind: "not_found" });
  });
});
