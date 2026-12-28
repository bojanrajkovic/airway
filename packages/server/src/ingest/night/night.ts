// Computes everything ingest writes for one night. A worker thread calls
// `NightComputation.compute`, and the main thread writes the result to the database.
import { FileChecksum } from "@airway/contract/derived/values";
import {
  adjustNight,
  findDisconnections,
  type AdjustedNight,
  type Disconnection,
} from "@airway/derived/disconnections";
import type { ScoredNight } from "@airway/derived/nights";
import type { EventRow } from "@airway/derived/rows";
import {
  ATTR_AIRWAY_ADJUSTED_AHI,
  ATTR_AIRWAY_DISCONNECTIONS,
  ATTR_AIRWAY_EVENTS_EXCLUDED,
} from "../../attributes.ts";
import type { Config } from "../../config.ts";
import type { CpapFolder } from "../../cpap-folder.ts";
import { getErrorKind } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import { getCurrentSpan } from "../../telemetry.ts";
import { BreathReader, type BreathBlock } from "./breaths.ts";
import { EdfFiles, getFailedPath, type FileCheck } from "../files/edf.ts";
import { EventScorer } from "./events.ts";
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
  scored: {
    row: ScoredNight["row"] & AdjustedNight["adjusted"];
    ahi: ScoredNight["ahi"];
    events: EventRow[];
  };
  disconnections: Disconnection[];
  adjustments: AdjustedNight["adjustments"];
  samples: SampleBlock[];
  breaths: BreathBlock[];
  /** Lists the checksum checks of every BRP, PLD, and EVE file in the night's task. */
  checks: FileCheck[];
  /** Maps each step to the seconds it took. */
  steps: Record<NightStep, number>;
};

/** Holds the result of a night that a worker computed. */
export type NightComputed = { kind: "computed"; night: NightResult };

/**
 * Reports a night that couldn't be computed. This is a plain object because a worker posts it to
 * the main thread, and an `Error` loses its `kind` and `path` when it's posted.
 *
 * - `reason` is the name that `getErrorKind` returns for the error, or `worker_failed` when the
 *   worker couldn't run the task.
 * - `path` is the path of the file that airway couldn't read or parse. It's undefined for any other
 *   error.
 */
export type NightFailed = {
  kind: "failed";
  reason: string;
  path: string | undefined;
  error: unknown;
};

/** Returns the `NightFailed` for an error that `NightComputation.compute` threw. */
export const toNightFailed = (error: unknown): NightFailed => ({
  kind: "failed",
  reason: getErrorKind(error),
  path: getFailedPath(error),
  error,
});

/**
 * Returns a check for every BRP, PLD, and EVE file in `task`, taken from `read` by path. A file
 * missing from `read`, such as a header-only BRP or a PLD outside every segment, is `unchecked`,
 * with null `bad_records`.
 */
function collectNightChecks(task: NightFiles, read: readonly FileCheck[]): FileCheck[] {
  const byPath = new Map(read.map((check) => [check.path, check]));

  return [...task.files, ...task.eveFiles].map(
    ({ path }) => byPath.get(path) ?? { path, checksum: FileChecksum.Unchecked, bad_records: null },
  );
}

/** Reads a night's files and computes everything that ingest writes for the night. */
export class NightComputation {
  constructor(
    private readonly segmenter: Segmenter,
    private readonly scorer: EventScorer,
    private readonly samples: SampleReader,
    private readonly breaths: BreathReader,
  ) {}

  /**
   * Computes a night's rows in this order:
   *
   * 1. Builds the segments and sessions.
   * 2. Scores the events.
   * 3. Reads the samples.
   * 4. Finds the disconnections and computes the adjusted AHI.
   * 5. Reads the breaths.
   *
   * Times the steps with `performance.now()`. Reads only the night's files, so a worker thread
   * without database pools can run it. When a step fails, throws that step's error.
   */
  async compute(task: NightFiles): Promise<NightResult> {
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

    const { checks, row, ahi, events } = await this.scorer.score({
      ...task,
      files: task.eveFiles,
      sessions: segments,
    });
    const eventsSeconds = lap();

    const samples = await this.samples.read(planned);
    const disconnections = findDisconnections(samples.blocks);
    const { adjusted, excludedBy, adjustments } = adjustNight({
      usage: task.day.signals["usage"] ?? 0,
      ahiCheck: ahi.outcome,
      events,
      sessions: segments.sessions,
      samples: samples.blocks,
      disconnections,
    });
    const samplesSeconds = lap();

    getCurrentSpan().setAttributes({
      [ATTR_AIRWAY_DISCONNECTIONS]: disconnections.length,
      [ATTR_AIRWAY_EVENTS_EXCLUDED]: excludedBy.filter((by) => by !== null).length,
      ...(adjusted.adjusted_ahi === null
        ? {}
        : { [ATTR_AIRWAY_ADJUSTED_AHI]: adjusted.adjusted_ahi }),
    });

    const breaths = await this.breaths.read(planned);
    const breathsSeconds = lap();

    return {
      night: task.night,
      segments,
      scored: {
        row: { ...row, ...adjusted },
        ahi,
        events: events.map((event, i) => ({ ...event, excluded_by: excludedBy[i] ?? null })),
      },
      disconnections,
      adjustments,
      samples: samples.blocks,
      breaths: breaths.blocks,
      checks: collectNightChecks(task, [...checks, ...samples.checks, ...breaths.checks]),
      steps: {
        [NightStep.Segments]: segmentsSeconds,
        [NightStep.Events]: eventsSeconds,
        [NightStep.Samples]: samplesSeconds,
        [NightStep.Breaths]: breathsSeconds,
      },
    };
  }
}

/**
 * Builds a `NightComputation` and its steps, which share one `EdfFiles`. Each worker thread calls
 * `createNightComputation` once. Tests that compute nights in the test's thread call it too, so
 * they run the same classes as a worker.
 */
export function createNightComputation(
  folder: CpapFolder,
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
