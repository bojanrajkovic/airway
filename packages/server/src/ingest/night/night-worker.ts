// Computes nights for the night pool. The build bundles this file as dist/night-worker.js. Each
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
 * Lists the messages a worker handles. For `warm_up`, the worker returns `"ready"` to tell the pool
 * that the bundle loaded. For `night`, it computes one night.
 */
export type WorkerMessage =
  | { kind: "warm_up" }
  | { kind: "night"; task: Serialized; traceparent: string | null };

/** Resolves to the data that the pool passes to each worker thread at startup. */
export type WorkerData = { config: Serialized };

let computation: NightComputation | undefined = undefined;

// Builds the thread's night computation once, from the config that the pool passed in `workerData`.
function build(data: WorkerData): NightComputation {
  const core = new CoreModule(transformer.deserialize<Config>(data.config));

  return nightComputation(core.config, core.logger.child({ thread: threadId }));
}

/**
 * Computes the night in `message` in a `computeNight` span, whose parent is the caller's span.
 * Returns the encoded result.
 */
export async function computeNight(
  message: WorkerMessage,
  data: WorkerData,
): Promise<"ready" | EncodedNight> {
  if (message.kind === "warm_up") {
    return "ready";
  }

  const task = decodeTask(message.task);
  const nights = (computation ??= build(data));
  const result = await context.with(contextOf(message.traceparent), () =>
    inSpanAsync("computeNight", (span) => {
      span.setAttribute(ATTR_AIRWAY_NIGHT, task.night.toString());

      return nights.compute(task);
    }),
  );

  return encodeNight(result);
}

/** Handles one message from the pool and moves the result's buffers back to the main thread. */
export default async function run(message: WorkerMessage): Promise<unknown> {
  // piscina's `workerData` is the value that the pool passed when it started this thread.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the pool always passes WorkerData
  const result = await computeNight(message, workerData as WorkerData);
  await flushSpans();

  return result === "ready"
    ? result
    : move({ [transferableSymbol]: result.transfer, [valueSymbol]: result.wire });
}
