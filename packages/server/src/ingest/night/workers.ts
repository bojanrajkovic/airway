// Runs each night's computation in a piscina worker pool, so a long import never blocks the main
// thread's HTTP handling.
import { err, ResultAsync, type Result } from "neverthrow";
import { Piscina } from "piscina";
import { transformer } from "@airway/contract/transformer";
import { ATTR_AIRWAY_NIGHT } from "../../attributes.ts";
import type { Config } from "../../config.ts";
import type { Logger } from "../../logger.ts";
import { currentSpan, currentTraceparent, Traced } from "../../telemetry.ts";
import { IngestMetrics } from "../metrics.ts";
import {
  decodeNight,
  encodeTask,
  type ComputeNightError,
  type NightResult,
  type NightWire,
} from "./night.ts";
import type { WorkerData, WorkerMessage } from "./night-worker.ts";
import type { NightFiles } from "./segments.ts";

/** The reason that /readyz reports until the warm-up succeeds. */
export type NightWorkersNotReady = { kind: "night_workers_not_ready" };

type Workers = Piscina<WorkerMessage, "ready" | NightWire>;

const workerFailed = (cause: unknown): ComputeNightError => ({ kind: "worker_failed", cause });

/**
 * Computes nights in a pool of up to `config.ingestWorkers` threads, each of which runs the worker
 * at `filename`.
 * The pool sends the whole config to each worker. Workers wait for tasks with `Atomics.waitAsync`,
 * because a blocking wait would freeze an idle worker's event loop and stop its telemetry from
 * exporting. The pool lowers their priority, so the main thread's requests run first when the CPUs
 * are busy.
 */
export class NightWorkers implements AsyncDisposable {
  private readonly log: Logger;
  private readonly metrics = new IngestMetrics();
  private workers: Workers | undefined = undefined;
  private warm = false;

  constructor(
    private readonly config: Config,
    logger: Logger,
    private readonly filename: string,
  ) {
    this.log = logger.child({ module: "NightWorkers" });
  }

  /** Returns `night_workers_not_ready` until a worker returns `"ready"` for the warm-up. */
  notReady(): NightWorkersNotReady[] {
    return this.warm ? [] : [{ kind: "night_workers_not_ready" }];
  }

  /** Starts the first worker thread. */
  start(): void {
    const workerData: WorkerData = { config: transformer.serialize(this.config) };
    const workers: Workers = new Piscina({
      filename: this.filename,
      minThreads: 1,
      maxThreads: this.config.ingestWorkers,
      // With piscina's default of 0, the pool stops an extra thread as soon as it goes idle and starts
      // another for the next task. Each new thread loads the worker bundle and the telemetry preload
      // again.
      idleTimeout: 60_000,
      atomics: "async",
      niceIncrement: 10,
      workerData,
    });
    // piscina emits `error` when a worker fails outside a task, for example when it can't load. An
    // `error` event with no listener throws and stops the server.
    workers.on("error", (error: unknown) => {
      this.log.error({ err: error }, "night worker failed");
    });
    this.workers = workers;
  }

  /**
   * Runs a warm-up task, which checks that a worker loads. On failure, it logs the error, and
   * `notReady()` keeps returning `night_workers_not_ready`.
   */
  async warmUp(): Promise<void> {
    await this.send({ kind: "warm_up" }).match(
      (answer) => {
        this.warm = answer === "ready";
      },
      (error) => {
        this.log.error({ error }, "night worker failed to start");
      },
    );
  }

  /** Computes one night in a worker and records its metrics. */
  @Traced()
  compute(task: NightFiles): ResultAsync<NightResult, ComputeNightError> {
    currentSpan().setAttribute(ATTR_AIRWAY_NIGHT, task.night.toString());
    const started = performance.now();
    const message: WorkerMessage = {
      kind: "night",
      task: encodeTask(task),
      traceparent: currentTraceparent(),
    };

    const elapsed = (): number => (performance.now() - started) / 1000;

    return this.send(message)
      .andThen((answer): Result<NightResult, ComputeNightError> =>
        answer === "ready"
          ? err(workerFailed(new Error('the worker returned "ready" for a night task')))
          : decodeNight(answer),
      )
      .andTee((night) => {
        this.metrics.succeeded(task, night, elapsed());
      })
      .orTee((error) => {
        this.metrics.failed(task, error, elapsed());
      });
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.workers?.destroy();
  }

  // Sends `message` to a worker. Before `start()`, it returns `worker_failed`, the same error as for
  // a crashed worker.
  private send(message: WorkerMessage): ResultAsync<"ready" | NightWire, ComputeNightError> {
    return ResultAsync.fromPromise(
      this.workers?.run(message) ?? Promise.reject(new Error("the night workers haven't started")),
      workerFailed,
    );
  }
}
