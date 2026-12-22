import type pg from "pg";
import type { CoreModule } from "../runtime/core.ts";
import { EdfFiles } from "./files/edf.ts";
import { Identification } from "./files/identification.ts";
import { FolderScanner } from "./files/scan.ts";
import { FileVersions } from "./files/versions.ts";
import type { NightWorkers } from "./night/workers.ts";
import { Importer } from "./services/import.ts";
import { Poller } from "./services/poller.ts";
import { RebuildCommand } from "./services/rebuild-command.ts";
import { Rebuilder } from "./services/rebuild.ts";
import { IngestLoop } from "./services/ingest-loop.ts";
import { StrWriter } from "./tables/write-str.ts";

/**
 * Builds the importer, the rebuilder, the rebuild command, and the ingest loop. They write through
 * `write`, the write pool. The constructor only builds these objects. Work starts when a caller
 * calls `loop.start`, `importer.importFolder`, `rebuilder.run`, or `rebuildCommand.run`. The
 * caller builds and starts the `NightWorkers`, so a test can pass an object that computes nights in
 * the test's thread.
 *
 * `lockTimeout` sets how long the loop's rebuild waits for the advisory lock. Tests shorten it.
 */
export class IngestModule {
  readonly importer: Importer;
  readonly rebuilder: Rebuilder;
  readonly rebuildCommand: RebuildCommand;
  readonly loop: IngestLoop;

  constructor(
    core: Pick<CoreModule, "config" | "logger" | "clock" | "folder">,
    write: pg.Pool,
    nights: Pick<NightWorkers, "compute">,
    lockTimeout?: Temporal.Duration,
  ) {
    const { config, logger, clock, folder } = core;
    const scanner = new FolderScanner(folder);

    this.importer = new Importer(config, clock, nights, {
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
}
