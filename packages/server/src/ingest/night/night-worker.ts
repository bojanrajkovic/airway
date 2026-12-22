// Computes nights for `NightWorkers`. The build bundles this file as dist/night-worker.js. Each
// worker thread loads it once and runs one task at a time. Workers inherit the main thread's
// `--import instrument.js`, so each one exports its own spans.
import { threadId } from "node:worker_threads";
import { context } from "@opentelemetry/api";
import type { Result } from "neverthrow";
import { move, transferableSymbol, valueSymbol, workerData } from "piscina";
import { transformer } from "@airway/contract/transformer";
import { ATTR_AIRWAY_NIGHT } from "../../attributes.ts";
import { CpapFolder } from "../../cpap-folder.ts";
import { createLogger } from "../../logger.ts";
import { contextOf, flushSpans, inSpanAsync } from "../../telemetry.ts";
import type { EdfFileError } from "../files/edf.ts";
import { nightComputation, type NightComputation, type NightResult } from "./night.ts";
import type { NightFiles } from "./segments.ts";
import { encodeNight, type WorkerConfig, type WorkerMessage } from "./wire.ts";

let computation: NightComputation | undefined = undefined;

function build(config: WorkerConfig): NightComputation {
  const logger = createLogger(config.logLevel).child({ thread: threadId });

  return nightComputation(new CpapFolder(config.cpapDataPath), config, logger);
}

/**
 * Computes the night in `task` inside a `computeNight` span, whose parent is the span that
 * `traceparent` identifies. On the thread's first night, also builds the thread's
 * `NightComputation` from `config`. The build runs inside the span, so the span records a build
 * failure.
 */
export async function computeNight(
  task: NightFiles,
  traceparent: string | null,
  config: WorkerConfig,
): Promise<Result<NightResult, EdfFileError>> {
  return await context.with(contextOf(traceparent), () =>
    inSpanAsync("computeNight", (span) => {
      span.setAttribute(ATTR_AIRWAY_NIGHT, task.night.toString());
      computation ??= build(config);

      return computation.compute(task);
    }),
  );
}

/**
 * Returns `"ready"` for a `warm_up` message. For a night message, runs `computeNight`, exports the
 * thread's spans, and moves the result's buffers back to the main thread.
 */
export default async function run(message: WorkerMessage): Promise<unknown> {
  if (message.kind === "warm_up") {
    return "ready";
  }

  // piscina's `workerData` is the config that `NightWorkers.start()` serialized.
  // oxlint-disable-next-line typescript/no-unsafe-argument -- piscina types `workerData` as any
  const config = transformer.deserialize<WorkerConfig>(workerData);
  const task = transformer.deserialize<NightFiles>(message.task);
  const { wire, transfer } = encodeNight(await computeNight(task, message.traceparent, config));
  await flushSpans();

  return move({ [transferableSymbol]: transfer, [valueSymbol]: wire });
}
