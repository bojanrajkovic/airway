import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "rolldown";
import { onTestFinished } from "vitest";
import { bundle } from "../../rolldown.config.ts";
import { NightWorkers } from "../../src/ingest/night/workers.ts";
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

/** Bundles the night worker as the server build does, and returns the bundle's path. */
export async function bundledWorker(): Promise<string> {
  const dir = await workerDir();
  await build(bundle("night-worker", "src/ingest/night/night-worker.ts", dir));

  return join(dir, "night-worker.js");
}

/**
 * Starts a `NightWorkers` that runs the worker at `filename`, and closes it when the test finishes.
 */
export function startWorkers(filename: string, core = testCore()): NightWorkers {
  const started = new NightWorkers(core.config, core.logger, filename);
  started.start();
  onTestFinished(async () => {
    await started[Symbol.asyncDispose]();
  });

  return started;
}
