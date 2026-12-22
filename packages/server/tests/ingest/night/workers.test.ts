import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NightWorkers } from "../../../src/ingest/night/workers.ts";
import {
  folderCore,
  nightTasks,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";
import { testCore } from "../../support/core.ts";
import { bundledWorker, startWorkers, workerDir } from "../../support/night-workers.ts";

// Writes a worker module with `source` as its body and returns its path.
async function worker(source: string): Promise<string> {
  const path = join(await workerDir(), "worker.mjs");
  await writeFile(path, source);

  return path;
}

const [task] = nightTasks(synthesizedNights([], 1));

if (task === undefined) {
  throw new Error("expected a synthetic night");
}

// Returns "ready" for the warm-up, and returns a read_failed error for a night, with the night's
// date as the error's path.
const ECHO = `
export default async function (message) {
  if (message.kind === "warm_up") return "ready";
  return { ok: false, error: { kind: "read_failed", path: message.task.json.night, cause: null } };
}
`;

describe("NightWorkers", () => {
  it('reports night_workers_not_ready until a worker returns "ready" for the warm-up', async () => {
    const nights = startWorkers(await worker(ECHO));

    expect(nights.notReady()).toEqual([{ kind: "night_workers_not_ready" }]);
    await nights.warmUp();
    expect(nights.notReady()).toEqual([]);
  });

  it("keeps reporting night_workers_not_ready when the worker can't load", async () => {
    const nights = startWorkers(await worker(`throw new Error("can't load");`));

    await nights.warmUp();

    expect(nights.notReady()).toEqual([{ kind: "night_workers_not_ready" }]);
  });

  it("sends the task to a worker and decodes its result", async () => {
    const nights = startWorkers(await worker(ECHO));

    expect((await nights.compute(task))._unsafeUnwrapErr()).toEqual({
      kind: "read_failed",
      path: task.night.toString(),
      cause: null,
    });
  });

  it("returns worker_failed before start", async () => {
    const { config, logger } = testCore();
    const nights = new NightWorkers(config, logger, await worker(ECHO));

    expect((await nights.compute(task))._unsafeUnwrapErr()).toMatchObject({
      kind: "worker_failed",
    });
  });

  it("returns worker_failed when the worker throws", async () => {
    const nights = startWorkers(
      await worker(`export default async function () { throw new Error("crashed"); }`),
    );

    expect((await nights.compute(task))._unsafeUnwrapErr()).toMatchObject({
      kind: "worker_failed",
    });
  });

  it("keeps an idle worker's event loop running between tasks", async () => {
    // A blocking wait between tasks would freeze the worker's timers, including the timer that
    // exports telemetry.
    const nights = startWorkers(
      await worker(`
let ticks = 0;
setInterval(() => { ticks += 1; }, 10);
export default async function () {
  return { ok: false, error: { kind: "read_failed", path: String(ticks), cause: null } };
}
`),
    );
    const ticks = async (): Promise<number> => {
      const error = (await nights.compute(task))._unsafeUnwrapErr();

      return error.kind === "worker_failed" ? Number.NaN : Number(error.path);
    };

    const before = await ticks();
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect((await ticks()) - before).toBeGreaterThan(5);
  });

  it("computes a synthetic night in the bundled worker", async () => {
    const synthetic = synthesizedNights([], 1);
    const [night] = nightTasks(synthetic);

    if (night === undefined) {
      throw new Error("expected a synthetic night");
    }

    const core = folderCore(await writeFolder(synthetic.files));
    const nights = startWorkers(await bundledWorker(), core);
    await nights.warmUp();
    const result = (await nights.compute(night))._unsafeUnwrap();

    expect(nights.notReady()).toEqual([]);
    expect(result.night.equals(night.night)).toBe(true);
    expect(result.scored.events).toHaveLength(
      synthetic.rows.events.filter((row) => row.night.equals(night.night)).length,
    );
    expect(result.samples.reduce((sum, { ts }) => sum + ts.length, 0)).toBe(
      synthetic.rows.samples.filter((row) => row.night.equals(night.night)).length,
    );
  }, 60_000);
});
