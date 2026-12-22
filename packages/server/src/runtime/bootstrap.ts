// Builds the process's long-lived objects for the server and for the rebuild command.
import { serve } from "@hono/node-server";
import type { Hono } from "hono";
import type { Config } from "../config.ts";
import { DbModule } from "../db/module.ts";
import { HistoryModule } from "../history/module.ts";
import { createApp } from "../http/app.ts";
import { IngestModule } from "../ingest/module.ts";
import { NightWorkers } from "../ingest/night/workers.ts";
import { LinksModule } from "../links/module.ts";
import { NotesModule } from "../notes/module.ts";
import { McpChannel, WebChannel } from "./channel.ts";
import { CoreModule } from "./core.ts";
import { ReadinessCheck, readServer } from "./startup.ts";

/**
 * The paths next to main.js that the server loads: the night worker bundle, the migrations folder,
 * and the web build. `webRoot` is undefined when there's no web build.
 */
export type Paths = { nightWorker: string; migrationsFolder: string; webRoot: string | undefined };

/**
 * The modules that the `Server` constructor takes. `Server.fromConfig` builds them for production,
 * and a test can build its own. `ingest` must write through `db`'s write pool.
 */
export type ServerParts = {
  db: DbModule;
  nightWorkers: Pick<NightWorkers, "start" | "warmUp" | "notReady"> & AsyncDisposable;
  ingest: IngestModule;
};

/**
 * The constructor builds the readiness check, the channels, and the HTTP app from `parts`. Disposing
 * the server stops what `start()` started, in the reverse order, and then closes the database pools.
 * The server disposes the modules in `parts`, so callers dispose only the server.
 */
export class Server implements AsyncDisposable {
  readonly app: Hono;
  private readonly resources = new AsyncDisposableStack();

  constructor(
    readonly core: Pick<CoreModule, "config" | "logger" | "clock" | "folder">,
    readonly parts: ServerParts,
    private readonly paths: Pick<Paths, "webRoot">,
  ) {
    const { db, nightWorkers, ingest } = parts;

    this.resources.use(db);
    this.resources.use(nightWorkers);

    // Before `start()` runs, `ingest.loop` reports `rebuilding`.
    const readiness = new ReadinessCheck([
      readServer(db, ingest.loop),
      nightWorkers,
      db.migrator,
      ingest.loop,
    ]);
    const shared = {
      links: new LinksModule(core, db),
      history: new HistoryModule(core, db),
      notes: new NotesModule(core, db),
    };

    this.app = createApp(
      core,
      { web: new WebChannel(core, db, shared), mcp: new McpChannel(core, db, shared) },
      { webRoot: paths.webRoot, readiness: async () => await readiness.check() },
    );
  }

  /** Builds the production modules from `config` and `paths`, and passes them to the constructor. */
  static fromConfig(config: Config, paths: Paths): Server {
    const core = new CoreModule(config);
    const db = new DbModule(core, paths);
    const nightWorkers = new NightWorkers(config, core.logger, paths.nightWorker);
    const ingest = new IngestModule(core, db.write.pool, nightWorkers);

    return new Server(core, { db, nightWorkers, ingest }, paths);
  }

  /**
   * Starts the night workers, the listener, the notes migrations, and ingest, in that order. The
   * migrations and ingest run in the background, so the listener responds to /healthz while they run.
   * They run at the same time, because derived doesn't depend on notes.
   */
  start(): void {
    const { config, logger } = this.core;
    const { db, nightWorkers, ingest } = this.parts;

    if (config.auth.mode === "none") {
      logger.warn("authentication is off, so every request acts as the configured local author");
    }

    if (this.paths.webRoot === undefined) {
      logger.info("no web build next to the server; serving the API only");
    }

    nightWorkers.start();
    // warmUp logs its own failure, and /readyz reports it.
    void nightWorkers.warmUp();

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

    db.migrator.start();
    this.resources.use(db.migrator);
    ingest.loop.start();
    this.resources.use(ingest.loop);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.resources.disposeAsync();
  }
}

/**
 * Runs `main.js rebuild` with `args` and resolves to the process's exit code. It builds the same
 * modules as the server and starts only the night workers.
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
    const nightWorkers = resources.use(new NightWorkers(config, core.logger, paths.nightWorker));

    nightWorkers.start();

    return await new IngestModule(core, db.write.pool, nightWorkers).rebuildCommand.run(args);
  } finally {
    await resources.disposeAsync();
  }
}
