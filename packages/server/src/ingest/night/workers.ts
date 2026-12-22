// Runs each night's computation in a piscina worker pool, so a long import never blocks the main
// thread's HTTP handling.
import { SpanStatusCode } from "@opentelemetry/api";
import { Piscina } from "piscina";
import { transformer } from "@airway/contract/transformer";
import { ATTR_AIRWAY_NIGHT, ATTR_ERROR_TYPE, ATTR_OUTCOME } from "../../attributes.ts";
import type { Config } from "../../config.ts";
import type { Logger } from "../../logger.ts";
import { HistogramMetric, type Outcome } from "../../metrics.ts";
import { currentSpan, currentTraceparent, Traced } from "../../telemetry.ts";
import type { NightComputed, NightFailed } from "./night.ts";
import type { NightFiles } from "./segments.ts";
import { decodeNight, type NightWire, type WorkerConfig, type WorkerMessage } from "./wire.ts";

/** The reason that /readyz reports until the warm-up succeeds. */
export type NightWorkersNotReady = { kind: "night_workers_not_ready" };

type Workers = Piscina<WorkerMessage, "ready" | NightWire>;

/**
 * Computes nights in a pool of up to `config.ingestWorkers` threads, each of which runs the worker
 * at `filename`. Workers wait for tasks with `Atomics.waitAsync`, because a blocking wait would
 * freeze an idle worker's event loop and stop its telemetry from exporting. The pool lowers their
 * priority, so the main thread's requests run first when the CPUs are busy.
 */
export class NightWorkers implements AsyncDisposable {
  private readonly log: Logger;
  private readonly queueDuration = new HistogramMetric({
    meter: "airway/ingest",
    name: "airway.ingest.queue.duration",
    description: "Time a night waited for a free worker.",
    unit: "s",
  });
  private readonly nightDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: "airway/ingest",
    name: "airway.ingest.night.duration",
    description: "Time from asking the pool for a night to its result, by outcome.",
    unit: "s",
  });
  private workers: Workers | undefined = undefined;
  private warm = false;

  constructor(
    private readonly config: WorkerConfig & Pick<Config, "ingestWorkers">,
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
    const { cpapDataPath, patient, logLevel } = this.config;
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
      workerData: transformer.serialize({
        cpapDataPath,
        patient,
        logLevel,
      } satisfies WorkerConfig),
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
    try {
      this.warm = (await this.send({ kind: "warm_up" })) === "ready";
    } catch (error) {
      this.log.error({ err: error }, "night worker failed to start");
    }
  }

  /**
   * Computes one night in a worker. Records how long the call took and, if the night succeeds, how
   * long the night waited for a worker.
   *
   * The returned promise never rejects. The importer starts nights before it awaits them, and Node
   * stops the process on an unhandled rejection. When a night fails, `compute` returns a
   * `NightFailed` and sets the span's `error.type` to the night's `reason`.
   */
  @Traced()
  async compute(task: NightFiles): Promise<NightComputed | NightFailed> {
    const span = currentSpan();
    span.setAttribute(ATTR_AIRWAY_NIGHT, task.night.toString());

    const started = performance.now();
    const outcome = await this.computeInWorker(task);
    const seconds = (performance.now() - started) / 1000;

    if (outcome.kind === "failed") {
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute(ATTR_ERROR_TYPE, outcome.reason);
      this.nightDuration.record(seconds, { [ATTR_OUTCOME]: "error" });

      return outcome;
    }

    const computing = Object.values(outcome.night.steps).reduce((sum, step) => sum + step, 0);

    this.queueDuration.record(Math.max(0, seconds - computing), {});
    this.nightDuration.record(seconds, { [ATTR_OUTCOME]: "ok" });

    return outcome;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.workers?.destroy();
  }

  // Returns a `NightFailed` whose `reason` is `worker_failed` when the worker crashes, when it
  // can't load, or when `start()` hasn't run.
  private async computeInWorker(task: NightFiles): Promise<NightComputed | NightFailed> {
    try {
      const answer = await this.send({
        kind: "night",
        task: transformer.serialize(task),
        traceparent: currentTraceparent(),
      });

      if (answer === "ready") {
        throw new Error('the worker returned "ready" for a night task');
      }

      return decodeNight(answer);
    } catch (error) {
      return { kind: "failed", reason: "worker_failed", path: undefined, error };
    }
  }

  // Sends `message` to a worker. Throws if `start()` hasn't run.
  private async send(message: WorkerMessage): Promise<"ready" | NightWire> {
    if (this.workers === undefined) {
      throw new Error("the night workers haven't started");
    }

    return await this.workers.run(message);
  }
}
