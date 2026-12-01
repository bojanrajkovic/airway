import type { Config } from "../config.ts";
import { createPools, type Pools } from "../db/pools.ts";
import { createNightPool, type NightPool } from "../ingest/pool.ts";
import type { Logger } from "../logger.ts";

/**
 * `AppContext` is the context object that the whole app shares. main.ts builds it once and passes
 * the whole object to each service, along with the service's own arguments. Each module logs
 * through `logger.child({ module })`.
 */
export type AppContext = {
  config: Config;
  logger: Logger;
  /** Returns the current time. Tests pass a clock that returns a fixed instant. */
  clock: () => Temporal.Instant;
  /** Contains one database pool for writes, one for the web API, and one for agents. */
  db: Pools;
  /** Computes nights in worker threads. */
  nightPool: NightPool;
};

/** Pairs a context with the stack that disposes its pools. */
export type OwnedContext = { ctx: AppContext; resources: AsyncDisposableStack };

/**
 * Builds the `AppContext` that the server and the rebuild command share. The night pool's workers
 * load `nightWorker`. Disposing `resources` closes the night pool and then the database pools.
 * Register anything that uses the pools, such as the listener, on `resources` after this returns,
 * so the stack disposes it before the pools.
 */
export function createAppContext(
  config: Config,
  logger: Logger,
  { nightWorker }: { nightWorker: string },
): OwnedContext {
  const resources = new AsyncDisposableStack();
  const ctx: AppContext = {
    config,
    logger,
    clock: () => Temporal.Now.instant(),
    db: resources.use(createPools(config, logger)),
    nightPool: resources.use(createNightPool({ config, logger }, { filename: nightWorker })),
  };

  return { ctx, resources };
}
