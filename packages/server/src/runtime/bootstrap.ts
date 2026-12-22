// Builds the process's long-lived objects for the server and for the rebuild command.
import { Channel } from "@airway/contract/author";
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
import { ChannelModule } from "./channel.ts";
import { CoreModule } from "./core.ts";
import { createServices, type Services } from "./services.ts";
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
  readonly nightWorkers: NightWorkers;
  readonly ingest: IngestModule;
  readonly app: Hono;
  private readonly resources = new AsyncDisposableStack();

  constructor(
    config: Config,
    private readonly paths: Paths,
  ) {
    this.core = new CoreModule(config);
    this.db = this.resources.use(new DbModule(this.core, paths));
    this.nightWorkers = this.resources.use(
      new NightWorkers(config, this.core.logger, paths.nightWorker),
    );
    this.ingest = new IngestModule(this.core, this.db.pools.write.pool, this.nightWorkers);

    // Before `start()` runs, `ingest.loop` reports `rebuilding`.
    const readiness = new ReadinessCheck([
      this.db,
      this.nightWorkers,
      this.db.migrator,
      this.ingest.loop,
    ]);
    const { pools } = this.db;
    const links = new LinksModule(this.core, pools);
    const history = new HistoryModule(this.core, pools);
    const notes = new NotesModule(this.core, pools);
    const services = (channel: Channel): Services =>
      createServices(
        new ChannelModule(this.core, pools, links, history, channel),
        links,
        history,
        notes,
      );

    this.app = createApp(
      this.core,
      { [Channel.Web]: services(Channel.Web), [Channel.Mcp]: services(Channel.Mcp) },
      { webRoot: paths.webRoot, readiness: async () => await readiness.check() },
    );
  }

  /**
   * Starts the night workers, the listener, the notes migrations, and ingest, in that order. The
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

    this.nightWorkers.start();
    // warmUp logs its own failure, and /readyz reports it.
    void this.nightWorkers.warmUp();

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
    this.ingest.loop.start();
    this.resources.use(this.ingest.loop);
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

    return await new IngestModule(core, db.pools.write.pool, nightWorkers).rebuildCommand.run(args);
  } finally {
    await resources.disposeAsync();
  }
}
