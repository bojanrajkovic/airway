import type pg from "pg";
import type { CoreModule } from "../runtime/core.ts";
import { EdfFiles } from "./files/edf.ts";
import { Identification } from "./files/identification.ts";
import { FolderScanner } from "./files/scan.ts";
import { FileVersions } from "./files/versions.ts";
import { Importer } from "./services/import.ts";
import { Poller } from "./services/poller.ts";
import { RebuildCommand } from "./services/rebuild-command.ts";
import { Rebuilder } from "./services/rebuild.ts";
import { IngestLoop, type IngestNotReady } from "./services/ingest-loop.ts";
import { StrWriter } from "./tables/write-str.ts";
import { IngestWorkers, type IngestWorkersNotReady } from "./workers/pool.ts";
import type { WorkerThreads } from "./workers/threads.ts";

/**
 * Builds the ingest workers, the importer, the rebuilder, the rebuild command, and the ingest loop.
 * All of them except the workers write through `write`, the write pool. The constructor only builds
 * these objects. Work starts when a caller calls `start`, `importer.importFolder`, `rebuilder.run`,
 * or `rebuildCommand.run`.
 *
 * `IngestWorkers` calls `startThreads` when it sends its first message. A test can pass a function
 * that returns a `WorkerThreads` that handles messages in the test's thread.
 *
 * `lockTimeout` sets how long the loop's rebuild waits for the advisory lock. Tests shorten it.
 */
export class IngestModule implements AsyncDisposable {
  readonly importer: Importer;
  readonly rebuilder: Rebuilder;
  readonly rebuildCommand: RebuildCommand;
  readonly loop: IngestLoop;
  private readonly workers: IngestWorkers;

  constructor(
    core: Pick<CoreModule, "config" | "logger" | "clock" | "folder">,
    write: pg.Pool,
    startThreads: () => WorkerThreads,
    lockTimeout?: Temporal.Duration,
  ) {
    const { config, logger, clock, folder } = core;
    const scanner = new FolderScanner(folder);

    this.workers = new IngestWorkers(logger, startThreads);
    this.importer = new Importer(config, clock, this.workers, {
      folder,
      scanner,
      versions: new FileVersions(folder, new EdfFiles(folder, logger), logger),
      identification: new Identification(folder),
      str: new StrWriter(logger),
    });
    this.rebuilder = new Rebuilder(logger, clock, write, scanner, this.importer);
    this.rebuildCommand = new RebuildCommand(logger, write, this.rebuilder);
    this.loop = new IngestLoop(
      logger,
      write,
      this.rebuilder,
      new Poller(logger, clock, write, this.importer),
      lockTimeout,
    );
  }

  /** Warms up the ingest workers and starts the loop. Both run in the background. */
  start(): void {
    // warmUp logs its own failure, and `notReady()` reports it.
    void this.workers.warmUp();
    this.loop.start();
  }

  /** Returns the reasons that the workers and the loop report to /readyz. */
  notReady(): (IngestWorkersNotReady | IngestNotReady)[] {
    return [...this.workers.notReady(), ...this.loop.notReady()];
  }

  /** Stops the loop, waits for a running poll or rebuild to finish, and then stops the workers. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.loop[Symbol.asyncDispose]();
    await this.workers[Symbol.asyncDispose]();
  }
}
