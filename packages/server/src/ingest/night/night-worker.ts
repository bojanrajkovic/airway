// Computes nights for `NightWorkers`. The build bundles this file as dist/night-worker.js. Each
// worker thread loads it once and runs one task at a time. Workers inherit the main thread's
// `--import instrument.js`, so each one exports its own spans.
import { threadId } from "node:worker_threads";
import { context } from "@opentelemetry/api";
import { move, transferableSymbol, valueSymbol, workerData } from "piscina";
import { transformer } from "@airway/contract/transformer";
import { ATTR_AIRWAY_NIGHT } from "../../attributes.ts";
import { CpapFolder } from "../../cpap-folder.ts";
import { createLogger } from "../../logger.ts";
import { contextOf, flushSpans, inSpanAsync } from "../../telemetry.ts";
import { nightComputation, type NightComputation } from "./night.ts";
import {
  decodeTask,
  encodeNight,
  type EncodedNight,
  type WorkerConfig,
  type WorkerData,
  type WorkerMessage,
} from "./wire.ts";

let computation: NightComputation | undefined = undefined;

// Builds the thread's night computation once, from the config that `NightWorkers` passed in
// `workerData`.
function build(data: WorkerData): NightComputation {
  const config = transformer.deserialize<WorkerConfig>(data.config);
  const logger = createLogger(config.logLevel).child({ thread: threadId });

  return nightComputation(new CpapFolder(config.cpapDataPath), config, logger);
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
