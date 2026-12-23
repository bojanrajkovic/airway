import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "rolldown";
import { onTestFinished } from "vitest";
import { bundle } from "../../rolldown.config.ts";
import { IngestWorkers } from "../../src/ingest/workers/pool.ts";
import { startPiscina } from "../../src/ingest/workers/threads.ts";
import { testCore } from "./core.ts";

// The tests write workers under the package directory, so a bundled worker resolves its
// dependencies from the package's node_modules.
const WORKERS = join(import.meta.dirname, "../../.test-workers");

/** Creates a directory for one test's worker, and deletes it when the test finishes. */
export async function workerDir(): Promise<string> {
  await mkdir(WORKERS, { recursive: true });
  const dir = await mkdtemp(join(WORKERS, "workers-"));
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  return dir;
}

/** Bundles the ingest worker as the server build does, and returns the bundle's path. */
export async function bundledWorker(): Promise<string> {
  const dir = await workerDir();
  await build(bundle("ingest-worker", "src/ingest/workers/ingest-worker.ts", dir));

  return join(dir, "ingest-worker.js");
}

/**
 * Returns an `IngestWorkers` that runs the worker at `filename`, and stops its threads when the test finishes.
 */
export function testWorkers(filename: string, core = testCore()): IngestWorkers {
  const workers = new IngestWorkers(core.logger, () => startPiscina(core, filename));
  onTestFinished(async () => {
    await workers[Symbol.asyncDispose]();
  });

  return workers;
}
