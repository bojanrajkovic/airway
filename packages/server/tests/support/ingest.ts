import type pg from "pg";
import { IngestModule } from "../../src/ingest/module.ts";
import { Poller } from "../../src/ingest/services/poller.ts";
import type { FolderImport } from "./cpap-folder.ts";

/**
 * Builds an `IngestModule` from `core` and `startThreads`, and returns a `Poller` that uses the
 * module's importer, writes through `write`, and reads `core.clock`.
 */
export const testPoller = ({ core, startThreads }: FolderImport, write: pg.Pool): Poller =>
  new Poller(core.logger, core.clock, write, new IngestModule(core, write, startThreads).importer);
