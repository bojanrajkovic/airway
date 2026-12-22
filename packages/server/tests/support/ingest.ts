import type pg from "pg";
import { IngestModule } from "../../src/ingest/module.ts";
import { Poller } from "../../src/ingest/services/poller.ts";
import { IngestLoop } from "../../src/ingest/services/ingest-loop.ts";
import type { FolderImport } from "./cpap-folder.ts";

/**
 * Builds an `IngestModule` from `core` and `nightPool`, and returns a `Poller` that uses the
 * module's importer, writes through `write`, and reads `core.clock`.
 */
export const testPoller = ({ core, nightPool }: FolderImport, write: pg.Pool): Poller =>
  new Poller(core.logger, core.clock, write, new IngestModule(core, write, nightPool).importer);

/**
 * Builds one `IngestModule`, and returns an `IngestLoop` that uses the module's rebuilder and a
 * `Poller` that uses the module's importer. A rebuild waits up to `lockTimeout` for the advisory
 * lock. The caller starts the returned `IngestLoop`.
 */
export function testIngestLoop(
  { core, nightPool }: FolderImport,
  write: pg.Pool,
  lockTimeout?: Temporal.Duration,
): IngestLoop {
  const { importer, rebuilder } = new IngestModule(core, write, nightPool);

  return new IngestLoop(
    core.logger,
    write,
    rebuilder,
    new Poller(core.logger, core.clock, write, importer),
    lockTimeout,
  );
}
