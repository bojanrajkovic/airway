import { Channel } from "@airway/contract/author";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { pino } from "pino";
import { LogLevel, type Config } from "../../src/config.ts";
import { errAsync } from "neverthrow";
import { CpapFolder } from "../../src/cpap-folder.ts";
import { DbModule } from "../../src/db/module.ts";
import { HistoryModule } from "../../src/history/module.ts";
import { createApp, type AppOptions } from "../../src/http/app.ts";
import type { NightWorkers } from "../../src/ingest/night/workers.ts";
import { LinksModule } from "../../src/links/module.ts";
import { NotesModule } from "../../src/notes/module.ts";
import { ChannelModule } from "../../src/runtime/channel.ts";
import type { CoreModule } from "../../src/runtime/core.ts";
import { createServices, type Services } from "../../src/runtime/services.ts";
import type { Readiness } from "../../src/runtime/startup.ts";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

const CONFIG: Config = {
  databaseUrl: "postgres://airway:secret@db.test:5432/airway",
  readDatabaseUrl: "postgres://airway:secret@db.test:5432/airway",
  patient: {
    name: "Test Patient",
    birthDate: Temporal.PlainDate.from("2012-06-15"),
    adultRulesFrom13: false,
  },
  timeZone: "America/Chicago",
  cpapDataPath: "/cpap-data",
  publicUrl: new URL("https://airway.example.test"),
  dataMissingCutoff: Temporal.PlainTime.from("15:00"),
  ingestWorkers: 1,
  port: 3000,
  logLevel: LogLevel.Info,
  auth: { mode: "none", author: { name: "Sam Rivera", email: "sam@example.test" } },
};

/**
 * Holds the config, logger, clock, and CPAP data folder that a test passes to the class or module it
 * builds.
 */
export type TestCore = Pick<CoreModule, "config" | "logger" | "clock" | "folder">;

/**
 * Returns a test core with a synthetic config, a silent logger, a fixed clock, and a `CpapFolder`
 * that reads the config's `cpapDataPath`.
 */
export function testCore(overrides: Partial<TestCore> = {}): TestCore {
  const config = overrides.config ?? CONFIG;

  return {
    config,
    logger: pino({ level: "silent" }),
    clock: () => Temporal.Instant.from("2026-01-15T12:00:00Z"),
    folder: new CpapFolder(config.cpapDataPath),
    ...overrides,
  };
}

/**
 * Returns a `DbModule` for `databaseUrl`, which defaults to the synthetic config's URL. A pool
 * connects only when a test runs a query.
 *
 * node-postgres times each connection attempt with `setTimeout`. If a test fakes `setTimeout` and
 * advances the clock past 5 seconds, any attempt still in progress fails. Set
 * `connectionTimeoutMillis` to 0 in that test to turn the timeout off.
 */
export function testDb(
  databaseUrl = CONFIG.databaseUrl,
  options: { connectionTimeoutMillis?: number } = {},
): DbModule {
  const core = testCore({ config: { ...CONFIG, databaseUrl, readDatabaseUrl: databaseUrl } });

  return new DbModule(core, { migrationsFolder, ...options });
}

/** Replaces `NightWorkers` in tests that don't compute nights. `compute` returns `worker_failed`. */
export const noNightWorkers: Pick<NightWorkers, "compute"> = {
  compute: () =>
    errAsync({ kind: "worker_failed", cause: new Error("this test has no night workers") }),
};

/** Builds each channel's services from `core` and `db`, as `Server` does. */
export function testServices(core: TestCore, db: DbModule): Record<Channel, Services> {
  const links = new LinksModule(core, db);
  const history = new HistoryModule(core, db);
  const notes = new NotesModule(core, db);
  const services = (channel: Channel): Services =>
    createServices(new ChannelModule(core, db, links, history, channel), links, history, notes);

  return { [Channel.Web]: services(Channel.Web), [Channel.Mcp]: services(Channel.Mcp) };
}

/** Builds the HTTP app from `core`, with the services that `testServices(core, db)` returns. */
export const testApp = (core: TestCore, db: DbModule, options: AppOptions): Hono =>
  createApp(core, testServices(core, db), options);

/** Resolves to `{ status: "ready" }`, for tests of routes other than /readyz. */
export const alwaysReady = async (): Promise<Readiness> =>
  await Promise.resolve({ status: "ready" });
