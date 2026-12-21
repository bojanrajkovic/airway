// Builds the process's long-lived objects for the server and for the rebuild command.
import { serve } from "@hono/node-server";
import type { Hono } from "hono";
import type { Config } from "../config.ts";
import { DbModule } from "../db/module.ts";
import { createApp } from "../http/app.ts";
import { IngestModule } from "../ingest/module.ts";
import { NightPool } from "../ingest/night/pool.ts";
import { startIngest, type Ingest } from "../ingest/services/startup.ts";
import type { AppContext } from "./context.ts";
import { CoreModule } from "./core.ts";
import { ReadinessCheck } from "./startup.ts";

/**
 * The paths next to main.js that the server loads: the night worker bundle, the migrations folder,
 * and the web build. `webRoot` is undefined when there's no web build.
 */
export type Paths = { nightWorker: string; migrationsFolder: string; webRoot: string | undefined };

/**
 * The constructor only builds the modules and the HTTP app. Disposing the server stops what
 * `start()` started, in the reverse order, and then closes the database pools.
 */
export class Server implements AsyncDisposable {
  readonly core: CoreModule;
  readonly db: DbModule;
  readonly nightPool: NightPool;
  readonly ingest: IngestModule;
  readonly app: Hono;
  private readonly ctx: AppContext;
  private readonly resources = new AsyncDisposableStack();
  private startup: Ingest | undefined = undefined;

  constructor(
    config: Config,
    private readonly paths: Paths,
  ) {
    this.core = new CoreModule(config);
    this.db = this.resources.use(new DbModule(this.core, paths));
    this.nightPool = this.resources.use(new NightPool(config, this.core.logger, paths.nightWorker));
    this.ingest = new IngestModule(this.core, this.db.pools.write.pool, this.nightPool);
    this.ctx = appContext(this.core, this.db, this.nightPool);

    // Until `start()` starts ingest, the check reports ingest as rebuilding.
    const readiness = new ReadinessCheck(this.db.pools.api, this.nightPool, this.db.migrator, {
      queryable: () => this.startup?.queryable() ?? false,
      status: () => this.startup?.status() ?? { kind: "rebuilding" },
    });
    this.app = createApp(this.ctx, {
      webRoot: paths.webRoot,
      readiness: async () => await readiness.check(),
    });
  }

  /**
   * Starts the night pool, the listener, the notes migrations, and ingest, in that order. The
   * migrations and ingest run in the background, so the listener responds to /healthz while they run.
   * They run at the same time, because derived doesn't depend on notes.
   */
  start(): void {
    const { config, logger } = this.core;

    if (config.auth.mode === "none") {
      logger.warn("authentication is off, so every request acts as the configured local author");
    }

    if (this.paths.webRoot === undefined) {
      logger.info("no web build next to the server; serving the API only");
    }

    this.nightPool.start();
    // warmUp logs its own failure, and /readyz reports it.
    void this.nightPool.warmUp();

    const listener = serve({ fetch: this.app.fetch, port: config.port }, ({ port }) => {
      logger.info({ port }, "listening");
    });
    this.resources.defer(async () => {
      await new Promise<void>((resolve, reject) => {
        listener.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      });
    });

    this.db.migrator.start();
    this.resources.use(this.db.migrator);
    this.startup = this.resources.use(startIngest(this.ctx, this.ingest));
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.resources.disposeAsync();
  }
}

/**
 * Runs `main.js rebuild` with `args` and resolves to the process's exit code. It builds the same
 * modules as the server and starts only the night pool.
 */
export async function runRebuild(
  config: Config,
  paths: Pick<Paths, "nightWorker" | "migrationsFolder">,
  args: string[],
): Promise<number> {
  const core = new CoreModule(config);
  const resources = new AsyncDisposableStack();

  try {
    const db = resources.use(new DbModule(core, paths));
    const nightPool = resources.use(new NightPool(config, core.logger, paths.nightWorker));

    nightPool.start();

    return await new IngestModule(core, db.pools.write.pool, nightPool).rebuildCommand.run(args);
  } finally {
    await resources.disposeAsync();
  }
}

// Builds the `AppContext` for ingest and the API from the modules and the night pool.
function appContext(core: CoreModule, db: DbModule, nightPool: NightPool): AppContext {
  return {
    config: core.config,
    logger: core.logger,
    clock: core.clock,
    db: db.pools,
    nightPool,
  };
}
