// Computes nights for `NightWorkers`. The build bundles this file as dist/night-worker.js. Each
// worker thread loads it once and runs one task at a time. Workers inherit the main thread's
// `--import instrument.js`, so each one exports its own spans.
import { threadId } from "node:worker_threads";
import { context } from "@opentelemetry/api";
import { move, transferableSymbol, valueSymbol, workerData } from "piscina";
import { transformer } from "@airway/contract/transformer";
import { ATTR_AIRWAY_NIGHT } from "../../attributes.ts";
import type { Config } from "../../config.ts";
import { CoreModule } from "../../runtime/core.ts";
import { contextOf, flushSpans, inSpanAsync } from "../../telemetry.ts";
import {
  decodeTask,
  encodeNight,
  nightComputation,
  type EncodedNight,
  type NightComputation,
} from "./night.ts";

type Serialized = ReturnType<typeof transformer.serialize>;

/**
 * Lists the messages a worker handles. For `warm_up`, the worker returns `"ready"` to tell
 * `NightWorkers` that the bundle loaded. For `night`, it computes one night.
 */
export type WorkerMessage =
  | { kind: "warm_up" }
  | { kind: "night"; task: Serialized; traceparent: string | null };

/** Resolves to the data that `NightWorkers` passes to each worker thread at startup. */
export type WorkerData = { config: Serialized };

let computation: NightComputation | undefined = undefined;

// Builds the thread's night computation once, from the config that `NightWorkers` passed in
// `workerData`.
function build(data: WorkerData): NightComputation {
  const core = new CoreModule(transformer.deserialize<Config>(data.config));

  return nightComputation(core.folder, core.config, core.logger.child({ thread: threadId }));
}

/**
 * Computes the night in `message` inside a `computeNight` span, whose parent is the caller's span.
 * On the thread's first night, builds the thread's `NightComputation` inside that span, so the span
 * records a failure to build it. Returns the encoded result.
 */
export async function computeNight(
  message: Extract<WorkerMessage, { kind: "night" }>,
  data: WorkerData,
): Promise<EncodedNight> {
  const task = decodeTask(message.task);
  const result = await context.with(contextOf(message.traceparent), () =>
    inSpanAsync("computeNight", (span) => {
      span.setAttribute(ATTR_AIRWAY_NIGHT, task.night.toString());
      computation ??= build(data);

      return computation.compute(task);
    }),
  );

  return encodeNight(result);
}

/**
 * Returns `"ready"` for a `warm_up` message. For a night message, runs `computeNight`, exports the
 * thread's spans, and moves the result's buffers back to the main thread.
 */
export default async function run(message: WorkerMessage): Promise<unknown> {
  if (message.kind === "warm_up") {
    return "ready";
  }

  // piscina's `workerData` is the value that `NightWorkers` passed when it started this thread.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- NightWorkers always passes WorkerData
  const result = await computeNight(message, workerData as WorkerData);
  await flushSpans();

  return move({ [transferableSymbol]: result.transfer, [valueSymbol]: result.wire });
}
