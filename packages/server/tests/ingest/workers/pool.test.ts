import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  folderCore,
  nightTasks,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";
import { testCore } from "../../support/core.ts";
import { bundledWorker, testWorkers, workerDir } from "../../support/ingest-workers.ts";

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

// Returns "ready" for the warm-up. For a night task, returns a `NightFailed` whose `reason` is
// `read_failed` and whose `path` is the night's date.
const ECHO = `
export default async function (message) {
  if (message.kind === "warm_up") return "ready";
  return { kind: "failed", reason: "read_failed", path: message.task.json.night, error: null };
}
`;

describe("IngestWorkers", () => {
  it("reports night_workers_not_ready until a worker replies to the warm-up", async () => {
    const nights = testWorkers(await worker(ECHO));

    expect(nights.getNotReadyReasons()).toEqual([{ kind: "night_workers_not_ready" }]);
    await nights.warmUp();
    expect(nights.getNotReadyReasons()).toEqual([]);
  });

  it("keeps reporting night_workers_not_ready when the worker can't load", async () => {
    const nights = testWorkers(await worker(`throw new Error("can't load");`));

    await nights.warmUp();

    expect(nights.getNotReadyReasons()).toEqual([{ kind: "night_workers_not_ready" }]);
  });

  it("sends the task to a worker and decodes its result", async () => {
    const nights = testWorkers(await worker(ECHO));

    expect(await nights.compute(task)).toEqual({
      kind: "failed",
      reason: "read_failed",
      path: task.night.toString(),
      error: null,
    });
  });

  it("returns worker_failed when the worker throws", async () => {
    const nights = testWorkers(
      await worker(`export default async function () { throw new Error("crashed"); }`),
    );

    expect(await nights.compute(task)).toMatchObject({ kind: "failed", reason: "worker_failed" });
  });

  it("resolves every queued night without an unhandled rejection when some nights fail in the worker", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };

    process.on("unhandledRejection", onUnhandled);
    onTestFinished(() => {
      process.off("unhandledRejection", onUnhandled);
    });
    const tasks = nightTasks(synthesizedNights([], 3));
    // testCore configures one worker, so the second and third nights wait while the first night
    // fails.
    const nights = testWorkers(
      await worker(`
export default async function (message) {
  const { night } = message.task.json;
  if (night !== "${tasks.at(-1)?.night.toString() ?? ""}") throw new Error("crashed on " + night);
  return { kind: "computed", payload: { json: { steps: {} } }, samples: [], breaths: [] };
}
`),
    );

    const computing = tasks.map(async (night) => await nights.compute(night));
    // The importer awaits a night only when a writer takes it, so the first nights can fail before
    // anything awaits them.
    await computing.at(-1);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await Promise.all(computing)).toMatchObject([
      ...tasks.slice(0, -1).map(({ night }) => ({
        kind: "failed",
        reason: "worker_failed",
        error: { message: `crashed on ${night.toString()}` },
      })),
      { kind: "computed" },
    ]);
    expect(unhandled).toEqual([]);
  });

  it("splits the requests into batches and returns the results in the requests' order", async () => {
    // The worker returns the first batch last. It sets each result's hash to the file's path and
    // the batch size.
    const workers = testWorkers(
      await worker(`
export default async function ({ requests }) {
  if (requests[0].path === "0") await new Promise((resolve) => setTimeout(resolve, 100));
  return requests.map(({ path }) => ({ kind: "inspected", header: null, sha256: path + "/" + requests.length }));
}
`),
      testCore({ config: { ...testCore().config, ingestWorkers: 2 } }),
    );
    const requests = Array.from({ length: 450 }, (_, i) => ({
      path: String(i),
      need: "hash" as const,
    }));

    const results = await workers.inspect(requests);

    expect(results).toEqual(
      requests.map(({ path }, i) => ({
        kind: "inspected",
        header: null,
        sha256: `${path}/${i < 400 ? "200" : "50"}`,
      })),
    );
  });

  it("rejects an inspection when the worker crashes", async () => {
    const workers = testWorkers(
      await worker(`export default async function () { throw new Error("crashed"); }`),
    );

    await expect(workers.inspect([{ path: "STR.edf", need: "hash" }])).rejects.toThrow("crashed");
  });

  it("returns a synthetic file's header and a failed read's reason from a bundled worker", async () => {
    const { files } = synthesizedNights([], 1);
    const brp = files.find(({ path }) => path.endsWith("_BRP.edf"));
    const workers = testWorkers(await bundledWorker(), folderCore(await writeFolder(files)));

    const results = await workers.inspect([
      { path: brp?.path ?? "", need: "both" },
      { path: "missing.edf", need: "both" },
    ]);

    expect(results).toMatchObject([
      { kind: "inspected", header: { size: { verdict: "read" } } },
      { kind: "failed", reason: "read_failed" },
    ]);
    expect(results[0]).toHaveProperty("header.header.start", expect.any(Temporal.PlainDateTime));
  }, 60_000);

  it("keeps an idle worker's event loop running between tasks", async () => {
    // A blocking wait between tasks would freeze the worker's timers, including the timer that
    // exports telemetry.
    const nights = testWorkers(
      await worker(`
let ticks = 0;
setInterval(() => { ticks += 1; }, 10);
export default async function () {
  return { kind: "failed", reason: "read_failed", path: String(ticks), error: null };
}
`),
    );
    const ticks = async (): Promise<number> => {
      const outcome = await nights.compute(task);

      return outcome.kind === "failed" ? Number(outcome.path) : Number.NaN;
    };

    const before = await ticks();
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect((await ticks()) - before).toBeGreaterThan(5);
  });

  it("computes a synthetic night in a bundled worker that doesn't import pg or Drizzle", async () => {
    const synthetic = synthesizedNights([], 1);
    const [night] = nightTasks(synthetic);

    if (night === undefined) {
      throw new Error("expected a synthetic night");
    }

    const core = folderCore(await writeFolder(synthetic.files));
    const bundle = await bundledWorker();
    const nights = testWorkers(bundle, core);
    await nights.warmUp();
    const outcome = await nights.compute(night);

    if (outcome.kind === "failed") {
      throw new Error("expected a computed night", { cause: outcome.error });
    }

    const result = outcome.night;

    expect(await readFile(bundle, "utf8")).not.toMatch(/(?:from|import) "(?:pg|drizzle-orm)[\/"]/v);
    expect(nights.getNotReadyReasons()).toEqual([]);
    expect(result.night.equals(night.night)).toBe(true);
    expect(result.scored.events).toHaveLength(
      synthetic.rows.events.filter((row) => row.night.equals(night.night)).length,
    );
    expect(result.samples.reduce((sum, { ts }) => sum + ts.length, 0)).toBe(
      synthetic.rows.samples.filter((row) => row.night.equals(night.night)).length,
    );
  }, 60_000);
});
