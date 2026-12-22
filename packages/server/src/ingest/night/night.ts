// Computes everything ingest writes for one night. A worker thread calls
// `NightComputation.compute`, and the main thread writes the result to the database.
import { err, ok, type Result, type ResultAsync } from "neverthrow";
import { FileChecksum } from "@airway/contract/derived/values";
import { transformer } from "@airway/contract/transformer";
import type { Config } from "../../config.ts";
import type { CpapFolder } from "../../cpap-folder.ts";
import type { Logger } from "../../logger.ts";
import { BreathReader, type BreathBlock } from "./breaths.ts";
import { EdfFiles, type EdfFileError, type FileCheck } from "../files/edf.ts";
import { EventScorer, type ScoredEvents } from "./events.ts";
import { SampleReader, type SampleBlock } from "./samples.ts";
import { Segmenter, type NightFiles, type NightSegments } from "./segments.ts";

/** Names the steps of `NightComputation.compute`, in the order it runs them. */
export enum NightStep {
  Segments = "segments",
  Events = "events",
  Samples = "samples",
  Breaths = "breaths",
}

/** Contains everything ingest writes for one night, plus the seconds each step took. */
export type NightResult = {
  night: Temporal.PlainDate;
  segments: NightSegments;
  scored: Omit<ScoredEvents, "checks">;
  samples: SampleBlock[];
  breaths: BreathBlock[];
  /** Lists the checksum checks of every BRP, PLD, and EVE file in the night's task. */
  checks: FileCheck[];
  /** Maps each step to the seconds it took. */
  steps: Record<NightStep, number>;
};

/** Says why a night couldn't be computed. Either a file read failed or the worker thread failed. */
export type ComputeNightError = EdfFileError | { kind: "worker_failed"; cause: unknown };

/**
 * Returns a check for every BRP, PLD, and EVE file in `task`, taken from `read` by path. A file
 * missing from `read`, such as a header-only BRP or a PLD outside every segment, is `unchecked`,
 * with null `bad_records`.
 */
export function nightChecks(task: NightFiles, read: readonly FileCheck[]): FileCheck[] {
  const byPath = new Map(read.map((check) => [check.path, check]));

  return [...task.files, ...task.eveFiles].map(
    ({ path }) => byPath.get(path) ?? { path, checksum: FileChecksum.Unchecked, bad_records: null },
  );
}

/** Reads a night's files and computes everything that ingest writes for the night. */
export class NightComputation {
  constructor(
    private readonly segmenter: Pick<Segmenter, "build">,
    private readonly scorer: Pick<EventScorer, "score">,
    private readonly samples: Pick<SampleReader, "read">,
    private readonly breaths: Pick<BreathReader, "read">,
  ) {}

  /**
   * Builds a night's segments and sessions, scores its events, and reads its samples and breaths,
   * in that order. Times each step with `performance.now()`. Reads only the night's files, so a
   * worker thread without database pools can run it.
   */
  compute(task: NightFiles): ResultAsync<NightResult, EdfFileError> {
    let mark = performance.now();
    const lap = (): number => {
      const now = performance.now();
      const seconds = (now - mark) / 1000;
      mark = now;

      return seconds;
    };

    const segments = this.segmenter.build(task);
    const segmentsSeconds = lap();
    const planned = { night: task.night, zone: task.zone, segments: segments.segments };

    return this.scorer
      .score({ ...task, files: task.eveFiles, sessions: segments })
      .map(({ checks, ...scored }) => ({ scored, eveChecks: checks, events: lap() }))
      .andThen((done) =>
        this.samples.read(planned).map((samples) => ({ ...done, samples, samplesSeconds: lap() })),
      )
      .andThen((done) =>
        this.breaths.read(planned).map((breaths): NightResult => ({
          night: task.night,
          segments,
          scored: done.scored,
          samples: done.samples.blocks,
          breaths: breaths.blocks,
          checks: nightChecks(task, [...done.eveChecks, ...done.samples.checks, ...breaths.checks]),
          steps: {
            [NightStep.Segments]: segmentsSeconds,
            [NightStep.Events]: done.events,
            [NightStep.Samples]: done.samplesSeconds,
            [NightStep.Breaths]: lap(),
          },
        })),
      );
  }
}

/**
 * Builds a `NightComputation` and its steps, which share one `EdfFiles`. Each worker thread calls
 * `nightComputation` once. Tests that compute nights in the test's thread call it too, so they run
 * the same classes as a worker.
 */
export function nightComputation(
  folder: Pick<CpapFolder, "read" | "open">,
  config: Pick<Config, "patient">,
  logger: Logger,
): NightComputation {
  const edf = new EdfFiles(folder, logger);

  return new NightComputation(
    new Segmenter(logger),
    new EventScorer(config, edf, logger),
    new SampleReader(edf),
    new BreathReader(edf),
  );
}

type Serialized = ReturnType<typeof transformer.serialize>;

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
