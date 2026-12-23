// Starts the worker threads that `IngestWorkers` sends its messages to.
import { Piscina } from "piscina";
import { transformer } from "@airway/contract/transformer";
import type { CoreModule } from "../../runtime/core.ts";
import type { WorkerConfig, WorkerMessage, WorkerReplies } from "./wire.ts";

/** What a worker returns for any kind of message. */
export type WorkerReply = WorkerReplies[keyof WorkerReplies];

/**
 * The threads that handle the messages that `IngestWorkers` sends. `run` resolves to the reply for
 * `message.kind`, and rejects when the worker crashes or can't load. The server uses
 * `startPiscina`, and a test can pass an object that handles messages in the test's thread.
 */
export type WorkerThreads = {
  run: (message: WorkerMessage) => Promise<WorkerReply>;
  destroy: () => Promise<void>;
};

/**
 * Starts a piscina pool of up to `config.ingestWorkers` threads, each of which runs the worker at
 * `filename`. Workers wait for tasks with `Atomics.waitAsync`, because a blocking wait would freeze
 * an idle worker's event loop and stop its telemetry from exporting. The pool lowers their priority,
 * so the main thread's requests run first when the CPUs are busy.
 */
export function startPiscina(
  { config, logger }: Pick<CoreModule, "config" | "logger">,
  filename: string,
): WorkerThreads {
  const { cpapDataPath, patient, logLevel } = config;
  const log = logger.child({ module: "IngestWorkers" });
  const threads = new Piscina<WorkerMessage, WorkerReply>({
    filename,
    minThreads: 1,
    maxThreads: config.ingestWorkers,
    // With piscina's default of 0, the pool stops an extra thread as soon as it goes idle and starts
    // another for the next task. Each new thread loads the worker bundle and the telemetry preload
    // again.
    idleTimeout: 60_000,
    atomics: "async",
    niceIncrement: 10,
    workerData: transformer.serialize({ cpapDataPath, patient, logLevel } satisfies WorkerConfig),
  });
  // piscina emits `error` when a worker fails outside a task, for example when it can't load. An
  // `error` event with no listener throws and stops the server.
  threads.on("error", (error: unknown) => {
    log.error({ err: error }, "ingest worker failed");
  });

  return threads;
}
