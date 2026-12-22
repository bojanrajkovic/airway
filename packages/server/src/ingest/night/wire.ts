// Defines the messages that `NightWorkers` and its worker threads exchange, and encodes them for
// `postMessage`.
import { err, ok, type Result } from "neverthrow";
import { transformer } from "@airway/contract/transformer";
import type { Config } from "../../config.ts";
import type { EdfFileError } from "../files/edf.ts";
import type { BreathBlock } from "./breaths.ts";
import type { NightResult } from "./night.ts";
import type { SampleBlock } from "./samples.ts";
import type { NightFiles } from "./segments.ts";

type Serialized = ReturnType<typeof transformer.serialize>;

/** The config fields that a worker thread reads. */
export type WorkerConfig = Pick<Config, "cpapDataPath" | "patient" | "logLevel">;

/**
 * Lists the messages a worker handles. For `warm_up`, the worker returns `"ready"` to tell
 * `NightWorkers` that the bundle loaded. For `night`, it computes one night.
 */
export type WorkerMessage =
  | { kind: "warm_up" }
  | { kind: "night"; task: Serialized; traceparent: string | null };

/** Resolves to the data that `NightWorkers` passes to each worker thread at startup. */
export type WorkerData = { config: Serialized };

/**
 * Serializes only the fields in `WorkerConfig`, because a caller can pass an object with more
 * fields, such as the whole `Config`.
 */
export const workerData = ({ cpapDataPath, patient, logLevel }: WorkerConfig): WorkerData => ({
  config: transformer.serialize({ cpapDataPath, patient, logLevel } satisfies WorkerConfig),
});

/**
 * Stores a night's result in a form that `postMessage` can send. Structured cloning can't copy
 * Temporal values, so `payload` stores them as superjson. The sample and breath columns stay typed
 * arrays, and the sender transfers their buffers instead of copying them. An error contains only
 * plain values and `Error` objects, so structured cloning copies it directly. When the error's
 * `cause` is an `Error`, structured cloning preserves that `Error`'s stack.
 */
export type NightWire =
  | { ok: true; payload: Serialized; samples: SampleBlock[]; breaths: BreathBlock[] }
  | { ok: false; error: EdfFileError };

/** Pairs a `NightWire` with the buffers to transfer along with it. */
export type EncodedNight = { wire: NightWire; transfer: ArrayBuffer[] };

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
export function encodeNight(result: Result<NightResult, EdfFileError>): EncodedNight {
  return result.match(
    ({ samples, breaths, ...rest }): EncodedNight => ({
      wire: { ok: true, payload: transformer.serialize(rest), samples, breaths },
      transfer: buffersOf(samples, breaths),
    }),
    (error): EncodedNight => ({ wire: { ok: false, error }, transfer: [] }),
  );
}

/** Rebuilds the result that `encodeNight` encoded, Temporal values included. */
export function decodeNight(wire: NightWire): Result<NightResult, EdfFileError> {
  return wire.ok
    ? ok({
        ...transformer.deserialize<Omit<NightResult, "samples" | "breaths">>(wire.payload),
        samples: wire.samples,
        breaths: wire.breaths,
      })
    : err(wire.error);
}

/**
 * Encodes a night's files for `postMessage`. Structured cloning can't copy the task's Temporal
 * values, which are the night, each file's ctime, and each header's start.
 */
export const encodeTask = (task: NightFiles): Serialized => transformer.serialize(task);

/** Rebuilds the task that `encodeTask` encoded. */
export const decodeTask = (payload: Serialized): NightFiles =>
  transformer.deserialize<NightFiles>(payload);
