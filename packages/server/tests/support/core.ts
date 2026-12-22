import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { pino } from "pino";
import { LogLevel, type Config } from "../../src/config.ts";
import { CpapFolder } from "../../src/cpap-folder.ts";
import { DbModule } from "../../src/db/module.ts";
import { HistoryModule } from "../../src/history/module.ts";
import { createApp, type AppOptions, type Channels } from "../../src/http/app.ts";
import { nightFailed } from "../../src/ingest/night/night.ts";
import type { NightWorkers } from "../../src/ingest/night/workers.ts";
import { LinksModule } from "../../src/links/module.ts";
import type { Logger } from "../../src/logger.ts";
import { NotesModule } from "../../src/notes/module.ts";
import { McpChannel, WebChannel } from "../../src/runtime/channel.ts";
import type { CoreModule } from "../../src/runtime/core.ts";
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
 * Returns a `DbModule` for `databaseUrl`, which defaults to the synthetic config's URL. The query
 * pools connect to `readDatabaseUrl`, which defaults to `databaseUrl`. A pool connects only when a
 * test runs a query. `logger` defaults to a silent logger.
 *
 * node-postgres times each connection attempt with `setTimeout`. If a test fakes `setTimeout` and
 * advances the clock past 5 seconds, any attempt still in progress fails. Set
 * `connectionTimeoutMillis` to 0 in that test to turn the timeout off.
 */
export function testDb(
  databaseUrl = CONFIG.databaseUrl,
  {
    readDatabaseUrl = databaseUrl,
    logger = pino({ level: "silent" }),
    ...options
  }: { readDatabaseUrl?: string; logger?: Logger; connectionTimeoutMillis?: number } = {},
): DbModule {
  const config = { ...CONFIG, databaseUrl, readDatabaseUrl };

  return new DbModule({ config, logger }, { migrationsFolder, ...options });
}

/** Replaces `NightWorkers` in tests that don't compute nights. `compute` returns a `NightFailed` for every night. */
export const noNightWorkers: Pick<NightWorkers, "compute"> = {
  compute: async () =>
    await Promise.resolve(nightFailed(new Error("this test has no night workers"))),
};

/** Builds each channel's services from `core` and `db`, as `Server` does. */
export function testServices(core: TestCore, db: DbModule): Channels {
  const shared = {
    links: new LinksModule(core, db),
    history: new HistoryModule(db),
    notes: new NotesModule(core, db),
  };

  return { web: new WebChannel(core, db, shared), mcp: new McpChannel(core, db, shared) };
}

/** Builds the HTTP app from `core`, with the services that `testServices(core, db)` returns. */
export const testApp = (core: TestCore, db: DbModule, options: AppOptions): Hono =>
  createApp(core, testServices(core, db), options);

/** Resolves to `{ status: "ready" }`, for tests of routes other than /readyz. */
export const alwaysReady = async (): Promise<Readiness> =>
  await Promise.resolve({ status: "ready" });
