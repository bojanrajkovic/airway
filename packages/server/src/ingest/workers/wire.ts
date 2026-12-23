// Defines the messages that `IngestWorkers` and its worker threads exchange, and encodes a night's
// result for `postMessage`.
import { transformer } from "@airway/contract/transformer";
import type { Config } from "../../config.ts";
import type { BreathBlock } from "../night/breaths.ts";
import type { NightComputed, NightFailed, NightResult } from "../night/night.ts";
import type { SampleBlock } from "../night/samples.ts";

type Serialized = ReturnType<typeof transformer.serialize>;

/** The config fields that a worker thread reads. */
export type WorkerConfig = Pick<Config, "cpapDataPath" | "patient" | "logLevel">;

/**
 * Lists the messages a worker handles. For `warm_up`, the worker returns `"ready"` to tell
 * `IngestWorkers` that the bundle loaded. For `night`, the worker computes one night. `task` contains
 * a `NightFiles` that `IngestWorkers` serialized with superjson.
 */
export type WorkerMessage =
  | { kind: "warm_up" }
  | { kind: "night"; task: Serialized; traceparent: string | null };

/** Maps each message's kind to the type of the worker's reply. */
export type WorkerReplies = { warm_up: "ready"; night: NightWire };

/**
 * Stores a night's result in a form that `postMessage` can send. Structured cloning can't copy
 * Temporal values, so `payload` stores them as superjson. The sample and breath columns stay typed
 * arrays, and the sender transfers their buffers instead of copying them. Structured cloning copies
 * a `NightFailed` directly, but it copies only the message, stack, and cause of the `Error` in
 * `error`.
 */
export type NightWire =
  | { kind: "computed"; payload: Serialized; samples: SampleBlock[]; breaths: BreathBlock[] }
  | NightFailed;

type EncodedNight = { wire: NightWire; transfer: ArrayBuffer[] };

// Returns each distinct ArrayBuffer that backs the blocks' typed arrays.
function buffersOf(
  samples: readonly SampleBlock[],
  breaths: readonly BreathBlock[],
): ArrayBuffer[] {
  const arrays = [
    ...samples.flatMap(({ ts, signals }) => [ts, ...Object.values(signals)]),
    ...breaths.flatMap(({ ts, duration, amplitude, inspiratory_volume }) => [
      ts,
      duration,
      amplitude,
      inspiratory_volume,
    ]),
  ];
  const buffers = new Set<ArrayBuffer>();

  for (const { buffer } of arrays) {
    if (buffer instanceof ArrayBuffer) {
      buffers.add(buffer);
    }
  }

  return [...buffers];
}

/** Encodes a night's result for `postMessage`, and lists the buffers to transfer. */
export function encodeNight(outcome: NightComputed | NightFailed): EncodedNight {
  if (outcome.kind === "failed") {
    return { wire: outcome, transfer: [] };
  }

  const { samples, breaths, ...rest } = outcome.night;

  return {
    wire: { kind: "computed", payload: transformer.serialize(rest), samples, breaths },
    transfer: buffersOf(samples, breaths),
  };
}

/** Rebuilds the result that `encodeNight` encoded, Temporal values included. */
export function decodeNight(wire: NightWire): NightComputed | NightFailed {
  if (wire.kind === "failed") {
    return wire;
  }

  return {
    kind: "computed",
    night: {
      ...transformer.deserialize<Omit<NightResult, "samples" | "breaths">>(wire.payload),
      samples: wire.samples,
      breaths: wire.breaths,
    },
  };
}
