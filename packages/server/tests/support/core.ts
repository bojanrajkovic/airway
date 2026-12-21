import { Channel } from "@airway/contract/author";
import type { Hono } from "hono";
import { pino } from "pino";
import { LogLevel, type Config } from "../../src/config.ts";
import { errAsync } from "neverthrow";
import { CpapFolder } from "../../src/cpap-folder.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { HistoryModule } from "../../src/history/module.ts";
import { createApp, type AppOptions } from "../../src/http/app.ts";
import type { NightPool } from "../../src/ingest/night/pool.ts";
import { LinksModule } from "../../src/links/module.ts";
import { NotesModule } from "../../src/notes/module.ts";
import { ChannelModule } from "../../src/runtime/channel.ts";
import type { CoreModule } from "../../src/runtime/core.ts";
import { createServices, type Services } from "../../src/runtime/services.ts";
import type { Readiness } from "../../src/runtime/startup.ts";

const CONFIG: Config = {
  databaseUrl: "postgres://airway:secret@db.test:5432/airway",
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

/** Holds the members of `NightPool` that tests use, `notReady` and `run`. */
export type TestNightPool = Pick<NightPool, "notReady" | "run">;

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
 * Returns the server's pools for the synthetic config's database URL. A pool connects only when a
 * test runs a query.
 */
export const testPools = (): Pools => createPools(CONFIG, pino({ level: "silent" }));

/** Stubs the night pool for tests that don't compute nights. Its `run` returns `worker_failed`. */
export const noNightPool: TestNightPool = {
  notReady: () => [{ kind: "night_pool_not_ready" }],
  run: () => errAsync({ kind: "worker_failed", cause: new Error("tests have no night pool") }),
};

/** Builds each channel's services from `core` and `pools`, as `Server` does. */
export function testServices(core: TestCore, pools: Pools): Record<Channel, Services> {
  const links = new LinksModule(core, pools);
  const history = new HistoryModule(core, pools);
  const notes = new NotesModule(core, pools);
  const services = (channel: Channel): Services =>
    createServices(new ChannelModule(core, pools, links, history, channel), links, history, notes);

  return { [Channel.Web]: services(Channel.Web), [Channel.Mcp]: services(Channel.Mcp) };
}

/** Builds the HTTP app from `core`, with the services that `testServices(core, pools)` returns. */
export const testApp = (core: TestCore, pools: Pools, options: AppOptions): Hono =>
  createApp(core, testServices(core, pools), options);

/** Resolves to `{ status: "ready" }`, for tests of routes other than /readyz. */
export const alwaysReady = async (): Promise<Readiness> =>
  await Promise.resolve({ status: "ready" });

/**
 * Creates the server's pools for a test that fakes `setTimeout`. node-postgres times each
 * connection attempt with `setTimeout`, so advancing the fake clock past 5 seconds would end an
 * attempt that is still in flight. These pools wait for a connection without a timeout.
 */
export function poolsForFakeTimers(databaseUrl: string): Pools {
  const pools = createPools({ databaseUrl }, pino({ level: "silent" }));

  for (const pool of [pools.write.pool, pools.api, pools.agent]) {
    pool.options.connectionTimeoutMillis = 0;
  }

  return pools;
}
