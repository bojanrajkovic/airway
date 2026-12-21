import { Channel } from "@airway/contract/author";
import type { Hono } from "hono";
import { pino } from "pino";
import { LogLevel, type Config } from "../../src/config.ts";
import { errAsync } from "neverthrow";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { HistoryModule } from "../../src/history/module.ts";
import { createApp, type AppOptions } from "../../src/http/app.ts";
import { LinksModule } from "../../src/links/module.ts";
import { NotesModule } from "../../src/notes/module.ts";
import { ChannelModule } from "../../src/runtime/channel.ts";
import type { AppContext } from "../../src/runtime/context.ts";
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

/** Stubs the night pool for tests that don't compute nights. Its `run` returns `worker_failed`. */
const noNightPool: AppContext["nightPool"] = {
  ready: false,
  run: () => errAsync({ kind: "worker_failed", cause: new Error("tests have no night pool") }),
};

/**
 * Returns an AppContext for tests with synthetic config, a silent logger, a fixed clock, and
 * database pools. A pool connects to its synthetic URL only when a test runs a query.
 */
export function testContext(overrides: Partial<AppContext> = {}): AppContext {
  const logger = pino({ level: "silent" });

  return {
    config: CONFIG,
    logger,
    clock: () => Temporal.Instant.from("2026-01-15T12:00:00Z"),
    db: createPools(CONFIG, logger),
    nightPool: noNightPool,
    ...overrides,
  };
}

/** Builds each channel's services from `ctx`'s config, logger, clock, and pools, as `Server` does. */
export function testServices(ctx: AppContext): Record<Channel, Services> {
  const links = new LinksModule(ctx, ctx.db);
  const history = new HistoryModule(ctx, ctx.db);
  const notes = new NotesModule(ctx, ctx.db);
  const services = (channel: Channel): Services =>
    createServices(new ChannelModule(ctx, ctx.db, links, history, channel), links, history, notes);

  return { [Channel.Web]: services(Channel.Web), [Channel.Mcp]: services(Channel.Mcp) };
}

/** Builds the HTTP app from `ctx` with the services that `testServices` builds. */
export const testApp = (ctx: AppContext, options: AppOptions): Hono =>
  createApp(ctx, testServices(ctx), options);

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
