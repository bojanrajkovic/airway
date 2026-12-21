import type { Config } from "../config.ts";
import type { Pools } from "../db/pools.ts";
import type { NightPool } from "../ingest/night/pool.ts";
import type { Logger } from "../logger.ts";

/**
 * The HTTP code reads the config, the logger, the clock, the database pools, and the night pool from
 * `AppContext`. `Server` builds it from `CoreModule`, `DbModule`, and the night pool, and passes it
 * to `createApp`. A function that takes the context logs through `ctx.logger.child({ module })`.
 */
export type AppContext = {
  config: Config;
  logger: Logger;
  /** Returns the current time. Tests pass a clock that returns a fixed instant. */
  clock: () => Temporal.Instant;
  /** Contains one database pool for writes, one for the web API, and one for agents. */
  db: Pools;
  /** Computes nights in worker threads. */
  nightPool: Pick<NightPool, "ready" | "run">;
};
