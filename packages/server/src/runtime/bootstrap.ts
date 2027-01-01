// Builds the process's long-lived objects for the server and for the rebuild command.
import { serve } from "@hono/node-server";
import type { Hono } from "hono";
import type { Config } from "../config.ts";
import { DbModule } from "../db/module.ts";
import { HistoryModule } from "../history/module.ts";
import { createApp } from "../http/app.ts";
import { IngestModule } from "../ingest/module.ts";
import { startPiscina, type WorkerThreads } from "../ingest/workers/threads.ts";
import { LinksModule } from "../links/module.ts";
import { NotesModule } from "../notes/module.ts";
import { McpChannel, WebChannel } from "./channel.ts";
import { CoreModule } from "./core.ts";
import { ReadinessCheck, createReadServerSource } from "./startup.ts";

/**
 * The paths next to main.js that the server loads: the ingest worker bundle, the migrations folder,
 * and the web build. `webRoot` is undefined when there's no web build.
 */
export type Paths = { ingestWorker: string; migrationsFolder: string; webRoot: string | undefined };

/** The paths that `Server` loads, and two timeouts that tests change. */
type ServerOptions = Pick<Paths, "migrationsFolder" | "webRoot"> & {
  connectionTimeoutMillis?: number;
  lockTimeout?: Temporal.Duration;
};

/**
 * The constructor builds the modules, the readiness check, the channels, and the HTTP app. Disposing
 * the server stops what `start()` started, in the reverse order, and then closes the database pools.
 *
 * The constructor passes `connectionTimeoutMillis` to `DbModule`, and `lockTimeout` to both `DbModule`
 * and `IngestModule`.
 */
export class Server implements AsyncDisposable {
  readonly app: Hono;
  private readonly db: DbModule;
  private readonly ingest: IngestModule;
  private readonly resources = new AsyncDisposableStack();

  constructor(
    private readonly core: CoreModule,
    startThreads: () => WorkerThreads,
    private readonly options: ServerOptions,
  ) {
    const db = this.resources.use(new DbModule(core, options));
    const ingest = new IngestModule(core, db.write.pool, startThreads, options.lockTimeout);

    this.db = db;
    this.ingest = ingest;

    // Before `start()` runs, `ingest.loop` reports `rebuilding`.
    const readiness = new ReadinessCheck([
      createReadServerSource(db, ingest.loop),
      db.migrator,
      ingest,
    ]);
    const shared = {
      links: new LinksModule(core, db),
      history: new HistoryModule(db),
      notes: new NotesModule(core, db),
    };

    this.app = createApp(
      core,
      { web: new WebChannel(core, db, shared), mcp: new McpChannel(core, db, shared) },
      { webRoot: options.webRoot, checkReadiness: async () => await readiness.check() },
    );
  }

  /**
   * Starts the listener, the notes migrations, and ingest, in that order. The migrations and ingest
   * run in the background, so the listener responds to /healthz while they run. They run at the same
   * time, because derived doesn't depend on notes.
   */
  start(): void {
    const { config, logger } = this.core;

    if (config.auth.mode === "none") {
      logger.warn("authentication is off, so every request acts as the configured local author");
    }

    if (config.browserTelemetry.kind === "off" && config.browserTelemetry.reason === "grpc") {
      logger.warn("browser telemetry is off, because OTEL_EXPORTER_OTLP_PROTOCOL is grpc");
    }

    if (this.options.webRoot === undefined) {
      logger.info("no web build next to the server; serving the API only");
    }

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
    this.ingest.start();
    this.resources.use(this.ingest);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.resources.disposeAsync();
  }
}

/**
 * Runs `main.js rebuild` with `args` and resolves to the process's exit code. It builds the
 * database and ingest modules, and runs only the rebuild command.
 */
export async function runRebuild(
  config: Config,
  paths: Pick<Paths, "ingestWorker" | "migrationsFolder">,
  args: string[],
): Promise<number> {
  const core = new CoreModule(config);
  const resources = new AsyncDisposableStack();

  try {
    const db = resources.use(new DbModule(core, paths));
    const ingest = resources.use(
      new IngestModule(core, db.write.pool, () => startPiscina(core, paths.ingestWorker)),
    );

    return await ingest.rebuildCommand.run(args);
  } finally {
    await resources.disposeAsync();
  }
}
