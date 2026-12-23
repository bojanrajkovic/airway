// Computes nights and inspects files on worker threads, so a long import never blocks the main
// thread's HTTP handling.
import { SpanStatusCode } from "@opentelemetry/api";
import { transformer } from "@airway/contract/transformer";
import { ATTR_AIRWAY_NIGHT, ATTR_ERROR_TYPE, ATTR_OUTCOME } from "../../attributes.ts";
import type { Logger } from "../../logger.ts";
import { HistogramMetric, type Outcome } from "../../metrics.ts";
import { getCurrentSpan, getCurrentTraceparent, Traced } from "../../telemetry.ts";
import type { FileInspection, FileRequest } from "../files/inspect.ts";
import type { NightComputed, NightFailed } from "../night/night.ts";
import type { NightFiles } from "../night/segments.ts";
import type { WorkerThreads } from "./threads.ts";
import { decodeInspection, decodeNight, type WorkerMessage, type WorkerReplies } from "./wire.ts";

/** The reason that /readyz reports until the warm-up succeeds. */
export type IngestWorkersNotReady = { kind: "night_workers_not_ready" };

// The number of files in one message to a worker. It's small enough to spread a rebuild's files
// evenly over the workers, and large enough that sending a batch takes much less time than reading
// its files.
const INSPECT_BATCH = 200;

/**
 * Sends nights and files to worker threads and returns the results. `IngestWorkers` calls
 * `startThreads` when it sends its first message. Disposing the `IngestWorkers` stops the threads.
 */
export class IngestWorkers implements AsyncDisposable {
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
  private threads: WorkerThreads | undefined = undefined;
  private warm = false;

  constructor(
    logger: Logger,
    private readonly startThreads: () => WorkerThreads,
  ) {
    this.log = logger.child({ module: "IngestWorkers" });
  }

  /** Returns `night_workers_not_ready` until a worker replies to the warm-up. */
  getNotReadyReasons(): IngestWorkersNotReady[] {
    return this.warm ? [] : [{ kind: "night_workers_not_ready" }];
  }

  /**
   * Runs a warm-up task, which checks that a worker loads. On failure, it logs the error, and
   * `getNotReadyReasons()` keeps returning `night_workers_not_ready`.
   */
  async warmUp(): Promise<void> {
    try {
      await this.send({ kind: "warm_up" });
      this.warm = true;
    } catch (error) {
      this.log.error({ err: error }, "ingest worker failed to start");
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
    const span = getCurrentSpan();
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

  /**
   * Reads the header, the hash, or both for each file in `requests` on the workers, and returns the
   * results in the same order. Returns a `failed` result for a file that can't be read or parsed.
   * Rejects when a worker crashes or can't load.
   */
  async inspect(requests: readonly FileRequest[]): Promise<FileInspection[]> {
    const traceparent = getCurrentTraceparent();
    const batches = Array.from({ length: Math.ceil(requests.length / INSPECT_BATCH) }, (_, i) =>
      requests.slice(i * INSPECT_BATCH, (i + 1) * INSPECT_BATCH),
    );
    const replies = await Promise.all(
      batches.map(
        async (batch) => await this.send({ kind: "inspect", requests: batch, traceparent }),
      ),
    );

    return replies.flat().map(decodeInspection);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.threads?.destroy();
  }

  // Returns a `NightFailed` whose `reason` is `worker_failed` when the worker crashes or can't load.
  private async computeInWorker(task: NightFiles): Promise<NightComputed | NightFailed> {
    try {
      return decodeNight(
        await this.send({
          kind: "night",
          task: transformer.serialize(task),
          traceparent: getCurrentTraceparent(),
        }),
      );
    } catch (error) {
      return { kind: "failed", reason: "worker_failed", path: undefined, error };
    }
  }

  // Sends `message` to a worker and returns its reply.
  private async send<K extends WorkerMessage["kind"]>(
    message: Extract<WorkerMessage, { kind: K }>,
  ): Promise<WorkerReplies[K]> {
    this.threads ??= this.startThreads();

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `run` types every reply as the union of the `WorkerReplies` types, but the worker returns the type for `message.kind`
    return (await this.threads.run(message)) as WorkerReplies[K];
  }
}
