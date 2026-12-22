// Runs one import pass over the CPAP data folder, for polls and rebuilds.
import type { Span } from "@opentelemetry/api";
import { okAsync, ResultAsync } from "neverthrow";
import type pg from "pg";
import { FileChecksum, FileKind } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import {
  derivedIndexStatements,
  derivedKeyStatements,
  type TableStatement,
} from "@airway/derived/ddl";
import { rebuildPercentilesPart } from "@airway/derived/percentiles";
import {
  ATTR_AIRWAY_FILE_CHECKSUM,
  ATTR_AIRWAY_FILE_KIND,
  ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED,
  ATTR_AIRWAY_INGEST_NIGHTS_FAILED,
  ATTR_AIRWAY_INGEST_NIGHTS_PLANNED,
  ATTR_AIRWAY_INGEST_NIGHTS_UNUSED,
  ATTR_AIRWAY_INGEST_STEP,
  ATTR_AIRWAY_INGEST_WRITE,
  ATTR_AIRWAY_TABLE,
  ATTR_OUTCOME,
} from "../../attributes.ts";
import { query, type QueryError } from "../../db/query.ts";
import type { WriteError } from "../../db/transaction.ts";
import type { Config } from "../../config.ts";
import { ReadFailed, type CpapFolder } from "../../cpap-folder.ts";
import type { Logger } from "../../logger.ts";
import { CounterMetric, GaugeMetric, HistogramMetric, timed, type Outcome } from "../../metrics.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import { fileError, type EdfFileError } from "../files/edf.ts";
import type { Identification } from "../files/identification.ts";
import { NightStep, type ComputeNightError, type NightResult } from "../night/night.ts";
import { planNights, planTasks, type NightPlan } from "../night/planner.ts";
import type { NightWorkers } from "../night/workers.ts";
import type { SeenFile } from "../files/readiness.ts";
import type { FolderScanner, ScannedFile } from "../files/scan.ts";
import type { NightFiles } from "../night/segments.ts";
import { readStr, type StrFile } from "../files/str.ts";
import type { FileStates, FileVersions, ImportedFile, ReadyFile } from "../files/versions.ts";
import type { StrWriter } from "../tables/write-str.ts";
import { writeNight, writePercentiles } from "../tables/write.ts";

/** Counts what one import pass did. */
export type ImportSummary = {
  planned: number;
  committed: number;
  /** Lists the nights whose compute or write failed. The next poll plans them again. */
  failed: Temporal.PlainDate[];
  /** Counts the nights older than STR.edf's first used day. Is null when STR.edf isn't ready. */
  nightsBeforeStr: number | null;
};

export type ImportError = EdfFileError | IdentificationError | WriteError | QueryError;

/** Reports an Identification.tgt that's missing its `#SRN` or `#PNA` line. */
type IdentificationError = { kind: "Error"; cause: unknown };

const identificationError = (error: unknown): EdfFileError | IdentificationError =>
  error instanceof ReadFailed ? fileError(error) : { kind: "Error", cause: error };

/**
 * The state that a `Poller` passes to the importer on every poll. The importer updates it in place.
 *
 * - `seen` stores what earlier polls found for each path.
 * - `percentilesDue` is true when the next recompute must cover every week and month. It starts
 *   as true, because an earlier process might have stopped after it committed a night and before it
 *   recomputed that night's periods.
 */
export type PollState = { seen: Map<string, SeenFile>; percentilesDue: boolean };

/**
 * The target of one import pass. `schema` is the schema that the pass writes to, and it determines
 * whether the pass is a poll or a rebuild. `client` holds the advisory lock, and each night write
 * uses a connection from `pool`.
 *
 * - `derived`: a poll. The pass plans only the nights whose files differ from `imported`, which lists
 *   the `files` rows. A new file version counts as first seen at `now`.
 * - `derived_next`: a rebuild. The pass plans every night that has ready files. A new file
 *   version counts as first seen at the file's `lastChanged` time.
 */
export type ImportTarget =
  | {
      schema: "derived";
      client: pg.ClientBase;
      pool: pg.Pool;
      imported: readonly ImportedFile[];
      state: PollState;
      now: Temporal.Instant;
    }
  | { schema: "derived_next"; client: pg.ClientBase; pool: pg.Pool };

/**
 * Returns the earlier of `file`'s mtime and ctime, which a rebuild uses as the time the file last
 * changed. A copy sets every ctime to the time of the copy. A copy that preserves file times then
 * sets each mtime to the original's, so an old file is ready at once. A copy from a host with a
 * skewed clock can set an mtime in the future, and this function then returns ctime.
 */
export const lastChanged = ({
  ctime,
  mtime,
}: Pick<ScannedFile, "ctime" | "mtime">): Temporal.Instant =>
  Temporal.Instant.compare(mtime, ctime) < 0 ? mtime : ctime;

/**
 * Collects the `CpapFolder`, the folder scanner, the file version check, the Identification.tgt
 * reader, and the STR.edf writer that an import pass calls.
 */
export type ImportSteps = {
  folder: Pick<CpapFolder, "read">;
  scanner: Pick<FolderScanner, "scan">;
  versions: Pick<FileVersions, "check">;
  identification: Pick<Identification, "read">;
  str: Pick<StrWriter, "write" | "checkHistory">;
};

/** Collects the connections, logger, and span that every step of one import pass uses. */
type ImportPass = Pick<ImportTarget, "schema" | "client" | "pool"> & {
  logger: Logger;
  span: Span;
};

/** Groups the plan, file states, and STR.edf that the steps after planning read. */
type Planned = { plan: NightPlan; states: FileStates; str: StrFile };

type NightOutcomes = { committed: Temporal.PlainDate[]; failed: Temporal.PlainDate[] };

/** Describes what `loadNights` did. `tasks` counts the nights it planned. */
type LoadedNights =
  | { kind: "str_not_ready" }
  | { kind: "loaded"; planned: Planned; tasks: number; outcomes: NightOutcomes };

/** Pairs a night's task with its pending result from the night workers. */
type ComputingNight = { task: NightFiles; result: ResultAsync<NightResult, ComputeNightError> };

/** Names the data that a database write stores, as the value of the `airway.ingest.write` attribute. */
export enum WriteKind {
  Night = "night",
  Str = "str",
}

const NIGHT_STEPS = valuesOf(NightStep);

// Only an `ok` read includes a checksum, because the checksums come from the night's result.
type FilesReadAttributes =
  | {
      [ATTR_AIRWAY_FILE_KIND]: FileKind;
      [ATTR_AIRWAY_FILE_CHECKSUM]: FileChecksum;
      [ATTR_OUTCOME]: "ok";
    }
  | { [ATTR_AIRWAY_FILE_KIND]: FileKind; [ATTR_OUTCOME]: "error" };

// Returns every BRP, PLD, and EVE file in a night's files. Each file includes the `kind` that the
// scan set.
const filesOf = ({ files, eveFiles }: NightFiles): ReadyFile[] => [...files, ...eveFiles];

// A full rebuild takes about 5% less time with 4 write connections than with 2. With 6, it takes
// as long as with 4.
const WRITERS = 4;

// A rebuild fills the percentiles with 3 statements at the same time. The `samples` key uses a
// fourth connection, and the other tables' statements use a fifth.
const PERCENTILE_PARTS = 3;

/** Runs each statement on its own pooled connection, all at the same time. */
const together = (pool: pg.Pool, statements: readonly string[]): ResultAsync<void, QueryError> =>
  ResultAsync.combine(statements.map((sql) => query(pool, sql))).map(() => undefined);

/** Runs the statements one after another, and stops at the first that fails. */
const inOrder = (pool: pg.Pool, statements: readonly string[]): ResultAsync<void, QueryError> =>
  statements.reduce<ResultAsync<void, QueryError>>(
    (done, sql) => done.andThen(() => query(pool, sql)).map(() => undefined),
    okAsync(undefined),
  );

/**
 * Yields each task with its pending result, in order, while `ahead` more tasks compute. Each yield
 * starts one more compute, which caps how many results wait for a writer.
 */
function* computeAhead(
  compute: (task: NightFiles) => ResultAsync<NightResult, ComputeNightError>,
  tasks: readonly NightFiles[],
  ahead: number,
): Generator<ComputingNight> {
  const start = (task: NightFiles): ComputingNight => ({ task, result: compute(task) });
  const queue = tasks.slice(0, ahead).map(start);
  let started = queue.length;

  for (let night = queue.shift(); night !== undefined; night = queue.shift()) {
    const following = tasks[started];

    if (following !== undefined) {
      queue.push(start(following));
      started += 1;
    }

    yield night;
  }
}

/** Runs import passes over the CPAP data folder, for polls and rebuilds. */
export class Importer {
  private readonly rows = new CounterMetric<{ [ATTR_AIRWAY_TABLE]: string }>({
    meter: "airway/ingest",
    name: "airway.ingest.rows",
    description: "Rows that ingest computed, by table.",
    unit: "{row}",
  });
  private readonly filesRead = new CounterMetric<FilesReadAttributes>({
    meter: "airway/ingest",
    name: "airway.ingest.files_read",
    description: "BRP, PLD, and EVE files that ingest read, by kind and outcome.",
    unit: "{file}",
  });
  private readonly stepDuration = new HistogramMetric<{ [ATTR_AIRWAY_INGEST_STEP]: NightStep }>({
    meter: "airway/ingest",
    name: "airway.ingest.step.duration",
    description: "Time each step of a night's computation took, by step.",
    unit: "s",
  });
  private readonly importDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: "airway/ingest",
    name: "airway.ingest.import.duration",
    description: "Time one import pass took, by outcome.",
    unit: "s",
  });
  private readonly writeDuration = new HistogramMetric<{
    [ATTR_AIRWAY_INGEST_WRITE]: WriteKind;
    [ATTR_OUTCOME]: Outcome;
  }>({
    meter: "airway/ingest",
    name: "airway.ingest.write.duration",
    description: "Time one database write took, by kind and outcome.",
    unit: "s",
  });
  private readonly percentilesDuration = new HistogramMetric<{ [ATTR_OUTCOME]: Outcome }>({
    meter: "airway/ingest",
    name: "airway.ingest.percentiles.duration",
    description: "Time one recompute of the period percentiles took, by outcome.",
    unit: "s",
  });
  private readonly nightsUnused = new GaugeMetric({
    meter: "airway/ingest",
    name: "airway.ingest.nights_unused",
    description: "Nights in the last import pass that STR.edf marks unused.",
    unit: "{night}",
  });

  constructor(
    private readonly config: Pick<Config, "ingestWorkers" | "timeZone">,
    private readonly clock: () => Temporal.Instant,
    private readonly nights: Pick<NightWorkers, "compute">,
    private readonly steps: ImportSteps,
  ) {}

  /**
   * Runs one import pass into `target.schema` and records the pass's duration. After the nights are
   * loaded, a poll uses `target.client` to recompute the percentiles of the committed nights' weeks
   * and months, or of every week and month when `state.percentilesDue` is true. A rebuild uses
   * connections from `target.pool` to build the indexes, add the foreign keys, and fill every
   * percentile. When STR.edf isn't ready, a pass skips the percentiles, and a rebuild also skips the
   * indexes and foreign keys. `logger` is the logger of the poll or rebuild that runs the pass.
   */
  @Traced()
  importFolder(target: ImportTarget, logger: Logger): ResultAsync<ImportSummary, ImportError> {
    const { schema, client, pool } = target;
    const log = logger.child({ module: "Importer", schema });
    const pass: ImportPass = { schema, client, pool, logger: log, span: currentSpan() };
    const record = (outcome: Outcome, seconds: number): void => {
      this.importDuration.record(seconds, { [ATTR_OUTCOME]: outcome });
    };

    const fillPercentiles = (loaded: LoadedNights): ResultAsync<void, WriteError | QueryError> => {
      if (loaded.kind === "str_not_ready") {
        return okAsync(undefined);
      }

      return target.schema === "derived"
        ? this.recomputePercentiles(pass, target.state, loaded.outcomes.committed)
        : this.finishTables(pass);
    };

    return timed(record, () =>
      this.loadNights(pass, target)
        .andThen((loaded) => fillPercentiles(loaded).map(() => loaded))
        .andThen((loaded) => this.finishImport(pass, loaded)),
    );
  }

  /**
   * Runs the first steps of an import pass:
   *
   * 1. Scans the CPAP data folder and checks which files are ready.
   * 2. Plans the nights whose ready files differ from the imported files. A rebuild starts with no
   *    imported files, so it plans every night that has ready files.
   * 3. Reads STR.edf, computes each planned night on the night workers, and writes it.
   *
   * Records a failed night and continues. Returns `str_not_ready` without planning when STR.edf isn't
   * ready, because the planner waits for STR.edf before it plans any night.
   */
  private loadNights(
    pass: ImportPass,
    target: ImportTarget,
  ): ResultAsync<LoadedNights, ImportError> {
    const { scanner, versions } = this.steps;
    const { imported, seen, since } =
      target.schema === "derived"
        ? { imported: target.imported, seen: target.state.seen, since: () => target.now }
        : { imported: [], seen: new Map<string, SeenFile>(), since: lastChanged };

    return ResultAsync.fromPromise(scanner.scan(), fileError)
      .andThen((scan) =>
        ResultAsync.fromSafePromise(
          versions.check(seen, scan, { now: this.clock(), since, imported }),
        ),
      )
      .andThen((states): ResultAsync<LoadedNights, ImportError> => {
        if (!states.ready.some(({ kind }) => kind === FileKind.Str)) {
          pass.span.setAttribute(ATTR_AIRWAY_INGEST_NIGHTS_PLANNED, 0);

          return okAsync({ kind: "str_not_ready" });
        }

        const plan = planNights(states, imported);

        return this.readStrFile().andThen((str) => this.loadPlanned(pass, { plan, states, str }));
      });
  }

  /**
   * Runs step 4 of a poll. When `state.percentilesDue` is true, recomputes the percentiles of every
   * period. Otherwise, recomputes only the weeks and months that the `committed` nights fall in. A
   * failure leaves `percentilesDue` true, so the next poll recomputes every period.
   */
  private recomputePercentiles(
    pass: ImportPass,
    state: PollState,
    committed: readonly Temporal.PlainDate[],
  ): ResultAsync<void, WriteError> {
    const [first, ...rest] = committed;

    if (!state.percentilesDue && first === undefined) {
      return okAsync(undefined);
    }

    const nights =
      state.percentilesDue || first === undefined ? "all" : ([first, ...rest] as const);

    const record = (outcome: Outcome, seconds: number): void => {
      this.percentilesDuration.record(seconds, { [ATTR_OUTCOME]: outcome });
    };

    state.percentilesDue = true;

    return timed(record, () => writePercentiles(pass.client, pass.schema, nights)).andTee(() => {
      state.percentilesDue = false;
    });
  }

  /**
   * Builds the indexes of `pass.schema`, adds its foreign keys, and fills `period_percentiles`. A
   * rebuild calls it after `loadNights`. Two sequences run at the same time on pooled connections:
   *
   * - `samples`: builds its indexes at the same time, and then adds its key while the percentile
   *   statements run.
   * - The other tables: adds the `files` key and the `breaths` key, and then builds the `breaths` and
   *   `events` indexes.
   *
   * Postgres's locks set the order within a sequence. An index build and a foreign key on one table
   * can't run at the same time, and neither can two foreign keys that reference `segments`. The
   * percentile statements scan `samples` by night, so they run after its indexes exist.
   */
  @Traced()
  private finishTables(pass: ImportPass): ResultAsync<void, QueryError> {
    const { pool, schema } = pass;
    const sqlOf = (statements: readonly TableStatement[], samples: boolean): string[] =>
      statements.filter(({ table }) => (table === "samples") === samples).map(({ sql }) => sql);
    const indexes = derivedIndexStatements(schema);
    const keys = derivedKeyStatements(schema);
    const record = (outcome: Outcome, seconds: number): void => {
      this.percentilesDuration.record(seconds, { [ATTR_OUTCOME]: outcome });
    };

    return ResultAsync.combine([
      together(pool, sqlOf(indexes, true)).andThen(() =>
        ResultAsync.combine([
          inOrder(pool, sqlOf(keys, true)),
          timed(record, () => this.writePercentiles(pass)),
        ]),
      ),
      inOrder(pool, [...sqlOf(keys, false), ...sqlOf(indexes, false)]),
    ]).map(() => undefined);
  }

  /** Fills `period_percentiles` by running `PERCENTILE_PARTS` statements at the same time. */
  @Traced()
  private writePercentiles({ pool, schema }: ImportPass): ResultAsync<void, QueryError> {
    const parts = Array.from({ length: PERCENTILE_PARTS }, (_, part) =>
      rebuildPercentilesPart(schema, part, PERCENTILE_PARTS),
    );

    return together(pool, parts);
  }

  /**
   * Runs the last steps of an import pass, after the percentiles are recomputed:
   *
   * 5. Rewrites the STR.edf tables when STR.edf or Identification.tgt changed.
   * 6. Counts the nights older than STR.edf's first used day.
   *
   * When a step fails, the pass stops and returns that step's error.
   */
  private finishImport(
    pass: ImportPass,
    loaded: LoadedNights,
  ): ResultAsync<ImportSummary, ImportError> {
    if (loaded.kind === "str_not_ready") {
      return okAsync({ planned: 0, committed: 0, failed: [], nightsBeforeStr: null });
    }

    const { planned, tasks, outcomes } = loaded;
    const { committed, failed } = outcomes;

    return this.rewriteStrTables(pass, planned)
      .andThen(() => this.steps.str.checkHistory(pass.client, pass.schema, planned.str))
      .map((nightsBeforeStr) => {
        pass.span.setAttributes({
          [ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED]: committed.length,
          [ATTR_AIRWAY_INGEST_NIGHTS_FAILED]: failed.length,
        });

        return { planned: tasks, committed: committed.length, failed, nightsBeforeStr };
      });
  }

  @Traced()
  private readStrFile(): ResultAsync<StrFile, EdfFileError> {
    return ResultAsync.fromPromise(this.steps.folder.read("STR.edf").then(readStr), fileError);
  }

  /** Computes and writes the planned nights. */
  private loadPlanned(pass: ImportPass, planned: Planned): ResultAsync<LoadedNights, never> {
    const { plan, states, str } = planned;
    const { tasks, unused } = planTasks(plan.nights, states, str.days, this.config.timeZone);

    if (unused.length > 0) {
      pass.logger.debug({ nights: unused.map(String) }, "nights unused in STR.edf");
    }

    this.nightsUnused.set(unused.length, {});
    pass.span.setAttributes({
      [ATTR_AIRWAY_INGEST_NIGHTS_PLANNED]: tasks.length,
      [ATTR_AIRWAY_INGEST_NIGHTS_UNUSED]: unused.length,
    });

    return ResultAsync.fromSafePromise(this.importNights(pass, tasks)).map(
      (outcomes): LoadedNights => ({ kind: "loaded", planned, tasks: tasks.length, outcomes }),
    );
  }

  /**
   * Computes `tasks` on the night workers and writes the resulting nights on up to `WRITERS` pooled
   * connections. Logs each night that fails and lists it in `failed`.
   */
  private async importNights(
    pass: ImportPass,
    tasks: readonly NightFiles[],
  ): Promise<NightOutcomes> {
    // Computing further ahead made a full rebuild about 15% slower, because the main thread spent its
    // time decoding results.
    const nights = computeAhead(
      (task) => this.computeNight(task),
      tasks,
      this.config.ingestWorkers * 2,
    );
    const outcomes: NightOutcomes = { committed: [], failed: [] };

    const writers = Array.from({ length: Math.min(WRITERS, tasks.length) }, async () => {
      await this.writeNights(pass, nights, outcomes);
    });
    await Promise.all(writers);

    // Writers take nights in order. When no write connection opens, the remaining nights count as
    // failed.
    const handled = outcomes.committed.length + outcomes.failed.length;
    outcomes.failed.push(...tasks.slice(handled).map(({ night }) => night));

    return outcomes;
  }

  /**
   * Computes one night. If the night succeeds, records its row counts, files read, and step
   * durations. If the night fails on a file, counts a read error.
   */
  private computeNight(task: NightFiles): ResultAsync<NightResult, ComputeNightError> {
    return this.nights
      .compute(task)
      .andTee((night) => {
        this.recordNight(task, night);
      })
      .orTee((error) => {
        this.recordFailure(task, error);
      });
  }

  private recordNight(task: NightFiles, night: NightResult): void {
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
  }

  /** If the night failed on a file, counts one read error for that file's kind. */
  private recordFailure(task: NightFiles, error: ComputeNightError): void {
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
  }

  /** Writes one computed night on `connection` and records whether it committed. */
  private async writeComputed(
    pass: ImportPass,
    connection: pg.PoolClient,
    { task, result }: ComputingNight,
    outcomes: NightOutcomes,
  ): Promise<void> {
    const record = (outcome: Outcome, seconds: number): void => {
      this.writeDuration.record(seconds, {
        [ATTR_AIRWAY_INGEST_WRITE]: WriteKind.Night,
        [ATTR_OUTCOME]: outcome,
      });
    };

    await result
      .andThen((computed) =>
        timed(record, () => writeNight(connection, pass.schema, { task, result: computed })),
      )
      .match(
        () => {
          outcomes.committed.push(task.night);
        },
        (error) => {
          pass.logger.warn({ night: task.night.toString(), error }, "night not imported");
          outcomes.failed.push(task.night);
        },
      );
  }

  /** Opens one pooled connection and writes nights from the iterator on it until the iterator ends. */
  private async writeNights(
    pass: ImportPass,
    nights: Iterator<ComputingNight>,
    outcomes: NightOutcomes,
  ): Promise<void> {
    await ResultAsync.fromPromise(pass.pool.connect(), (cause) => cause).match(
      async (connection) => {
        try {
          for (let night = nights.next(); night.done !== true; night = nights.next()) {
            await this.writeComputed(pass, connection, night.value, outcomes);
          }
        } finally {
          connection.release();
        }
      },
      (cause) => {
        pass.logger.warn({ err: cause }, "write connection not opened");
      },
    );
  }

  /** Rewrites the STR.edf tables when `plan.rewriteStrTables` is set and Identification.tgt is ready. */
  private rewriteStrTables(
    pass: ImportPass,
    { plan, states, str }: Planned,
  ): ResultAsync<void, EdfFileError | IdentificationError | WriteError> {
    if (
      !plan.rewriteStrTables ||
      !states.ready.some(({ kind }) => kind === FileKind.Identification)
    ) {
      return okAsync(undefined);
    }

    const record = (outcome: Outcome, seconds: number): void => {
      this.writeDuration.record(seconds, {
        [ATTR_AIRWAY_INGEST_WRITE]: WriteKind.Str,
        [ATTR_OUTCOME]: outcome,
      });
    };

    const files = states.ready.filter(({ night }) => night === null);

    return ResultAsync.fromPromise(this.steps.identification.read(), identificationError)
      .andThen((identification) =>
        timed(record, () =>
          this.steps.str.write(pass.client, pass.schema, { str, identification, files }),
        ),
      )
      .map(() => undefined);
  }
}
