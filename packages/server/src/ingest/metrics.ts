// `IngestMetrics` records each night's result, and `ImportMetrics` records each import pass and its
// database writes.
import type { ResultAsync } from "neverthrow";
import { FileChecksum, type FileKind } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import {
  ATTR_AIRWAY_FILE_CHECKSUM,
  ATTR_AIRWAY_FILE_KIND,
  ATTR_AIRWAY_INGEST_STEP,
  ATTR_AIRWAY_INGEST_WRITE,
  ATTR_AIRWAY_TABLE,
  ATTR_OUTCOME,
} from "../attributes.ts";
import { CounterMetric, GaugeMetric, HistogramMetric } from "../metrics.ts";
import { NightStep, type NightResult } from "./night/night.ts";
import type { NightPoolError } from "./night/pool.ts";
import type { NightFiles } from "./night/segments.ts";
import type { ReadyFile } from "./files/versions.ts";

const METER = "airway/ingest";
const NIGHT_STEPS = valuesOf(NightStep);

/** Names the data that a database write stores, as the value of the `airway.ingest.write` attribute. */
export enum WriteKind {
  Night = "night",
  Str = "str",
}

/** Names how a timed step ended. */
export type Outcome = "ok" | "error";

// Returns every BRP, PLD, and EVE file in a night's files. Each file includes the `kind` that the scan set.
const filesOf = ({ files, eveFiles }: NightFiles): ReadyFile[] => [...files, ...eveFiles];

/**
 * Counts the rows and files of each night, and records how long the night waited for a worker, how
 * long each step took, and how long the whole night took.
 */
export class IngestMetrics {
  private readonly rows = new CounterMetric<{ [ATTR_AIRWAY_TABLE]: string }>({
    meter: METER,
    name: "airway.ingest.rows",
    description: "Rows that ingest computed, by table.",
    unit: "{row}",
  });
  // Only an `ok` read includes a checksum, because the checksums come from the night's result.
  private readonly filesRead = new CounterMetric<
    | {
        [ATTR_AIRWAY_FILE_KIND]: FileKind;
        [ATTR_AIRWAY_FILE_CHECKSUM]: FileChecksum;
        [ATTR_OUTCOME]: "ok";
      }
    | { [ATTR_AIRWAY_FILE_KIND]: FileKind; [ATTR_OUTCOME]: "error" }
  >({
    meter: METER,
    name: "airway.ingest.files_read",
    description: "BRP, PLD, and EVE files that ingest read, by kind and outcome.",
    unit: "{file}",
  });
  private readonly nightDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: METER,
    name: "airway.ingest.night.duration",
    description: "Time from asking the pool for a night to its result, by outcome.",
    unit: "s",
  });
  private readonly stepDuration = new HistogramMetric<{ [ATTR_AIRWAY_INGEST_STEP]: NightStep }>({
    meter: METER,
    name: "airway.ingest.step.duration",
    description: "Time each step of a night's computation took, by step.",
    unit: "s",
  });
  private readonly queueDuration = new HistogramMetric({
    meter: METER,
    name: "airway.ingest.queue.duration",
    description: "Time a night waited for a free worker.",
    unit: "s",
  });

  /** Records a night that `run` computed in `seconds`. */
  succeeded(task: NightFiles, night: NightResult, seconds: number): void {
    const rows = {
      segments: night.segments.segments.length,
      sessions: night.segments.sessions.length,
      events: night.scored.events.length,
      samples: night.samples.reduce((sum, { ts }) => sum + ts.length, 0),
      breaths: night.breaths.reduce((sum, { ts }) => sum + ts.length, 0),
    };

    for (const [table, count] of Object.entries(rows)) {
      this.rows.add(count, { [ATTR_AIRWAY_TABLE]: table });
    }

    const checksums = new Map(night.checks.map(({ path, checksum }) => [path, checksum]));

    for (const { kind, path } of filesOf(task)) {
      this.filesRead.increment({
        [ATTR_AIRWAY_FILE_KIND]: kind,
        [ATTR_AIRWAY_FILE_CHECKSUM]: checksums.get(path) ?? FileChecksum.Unchecked,
        [ATTR_OUTCOME]: "ok",
      });
    }

    for (const step of NIGHT_STEPS) {
      this.stepDuration.record(night.steps[step], { [ATTR_AIRWAY_INGEST_STEP]: step });
    }

    const computing = NIGHT_STEPS.reduce((sum, step) => sum + night.steps[step], 0);
    this.queueDuration.record(Math.max(0, seconds - computing), {});
    this.nightDuration.record(seconds, { [ATTR_OUTCOME]: "ok" });
  }

  /**
   * Records a night that failed after `seconds`. If a file read failed, it also counts one read
   * error for that file's kind.
   */
  failed(task: NightFiles, error: NightPoolError, seconds: number): void {
    const failedFile =
      error.kind === "worker_failed"
        ? undefined
        : filesOf(task).find(({ path }) => path === error.path);

    if (failedFile !== undefined) {
      this.filesRead.increment({
        [ATTR_AIRWAY_FILE_KIND]: failedFile.kind,
        [ATTR_OUTCOME]: "error",
      });
    }

    this.nightDuration.record(seconds, { [ATTR_OUTCOME]: "error" });
  }
}

/**
 * Runs `step` and passes its outcome and duration in seconds to `record`. Returns `step`'s result.
 */
export function timed<T, E>(
  record: (outcome: Outcome, seconds: number) => void,
  step: () => ResultAsync<T, E>,
): ResultAsync<T, E> {
  const start = performance.now();
  const seconds = (): number => (performance.now() - start) / 1000;

  return step()
    .andTee(() => {
      record("ok", seconds());
    })
    .orTee(() => {
      record("error", seconds());
    });
}

/** Records each import pass, its database writes, and its percentile recomputes. */
export class ImportMetrics {
  private readonly importDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: METER,
    name: "airway.ingest.import.duration",
    description: "Time one import pass took, by outcome.",
    unit: "s",
  });
  private readonly unusedNights = new GaugeMetric({
    meter: METER,
    name: "airway.ingest.nights_unused",
    description: "Nights in the last import pass that STR.edf marks unused.",
    unit: "{night}",
  });
  private readonly writeDuration = new HistogramMetric<{
    [ATTR_AIRWAY_INGEST_WRITE]: WriteKind;
    [ATTR_OUTCOME]: Outcome;
  }>({
    meter: METER,
    name: "airway.ingest.write.duration",
    description: "Time one database write took, by kind and outcome.",
    unit: "s",
  });
  private readonly percentilesDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: METER,
    name: "airway.ingest.percentiles.duration",
    description: "Time one recompute of the period percentiles took, by outcome.",
    unit: "s",
  });

  /** Records how long one import pass took, by outcome. */
  imported(outcome: Outcome, seconds: number): void {
    this.importDuration.record(seconds, { [ATTR_OUTCOME]: outcome });
  }

  /** Records how many nights the last import pass found unused. */
  nightsUnused(count: number): void {
    this.unusedNights.set(count, {});
  }

  /** Records how long a database write took, by kind and outcome. */
  wrote(write: WriteKind, outcome: Outcome, seconds: number): void {
    this.writeDuration.record(seconds, {
      [ATTR_AIRWAY_INGEST_WRITE]: write,
      [ATTR_OUTCOME]: outcome,
    });
  }

  /** Records how long one recompute of the period percentiles took, by outcome. */
  recomputedPercentiles(outcome: Outcome, seconds: number): void {
    this.percentilesDuration.record(seconds, { [ATTR_OUTCOME]: outcome });
  }
}
