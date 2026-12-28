// Runs one import pass over the CPAP data folder, for polls and rebuilds.
import { SpanStatusCode, type Span } from "@opentelemetry/api";
import type pg from "pg";
import { FileChecksum, FileKind } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import {
  buildDerivedIndexStatements,
  buildDerivedKeyStatements,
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
  ATTR_ERROR_TYPE,
  ATTR_OUTCOME,
} from "../../attributes.ts";
import { getErrorKind } from "../../db/query.ts";
import type { Config } from "../../config.ts";
import type { CpapFolder } from "../../cpap-folder.ts";
import type { Logger } from "../../logger.ts";
import { CounterMetric, GaugeMetric, HistogramMetric, type Outcome } from "../../metrics.ts";
import { settleAll } from "../../promises.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";
import type { Identification } from "../files/identification.ts";
import {
  NightStep,
  type NightComputed,
  type NightFailed,
  type NightResult,
} from "../night/night.ts";
import { getNightKeys, planNights, planTasks, type NightPlan } from "../night/planner.ts";
import type { IngestWorkers } from "../workers/pool.ts";
import type { SeenFile } from "../files/readiness.ts";
import type { FolderScanner, ScannedFile } from "../files/scan.ts";
import type { NightFiles } from "../night/segments.ts";
import { readStr, type StrFile } from "../files/str.ts";
import type { FileStates, FileVersions, ImportedFile, ReadyFile } from "../files/versions.ts";
import type { StrHistory } from "../tables/str-history.ts";
import type { StrWriter } from "../tables/write-str.ts";
import { writeNight, writePercentiles } from "../tables/write.ts";

/** Counts what one import pass did. */
export type ImportSummary = {
  planned: number;
  committed: number;
  /**
   * Lists the nights whose compute or write failed. A poll also lists the nights that no writer took.
   * The next poll plans them all again.
   */
  failed: Temporal.PlainDate[];
  /**
   * Counts the nights older than the first used day in the saved STR.edf days. Is null when STR.edf isn't
   * ready.
   */
  nightsBeforeStr: number | null;
};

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
 *   version counts as first seen at the time that `getLastChanged` returns for the file.
 *   `checkNights` throws when the rebuild would drop a stored night that isn't in `importable`. The
 *   pass calls it before it loads any night.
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
  | {
      schema: "derived_next";
      client: pg.ClientBase;
      pool: pg.Pool;
      checkNights: (importable: readonly string[]) => Promise<void>;
    };

/**
 * Returns the earlier of `file`'s mtime and ctime, which a rebuild uses as the time the file last
 * changed. A copy sets every ctime to the time of the copy. A copy that preserves file times then
 * sets each mtime to the original's, so an old file is ready at once. A copy from a host with a
 * skewed clock can set an mtime in the future, and this function then returns ctime.
 */
export const getLastChanged = ({
  ctime,
  mtime,
}: Pick<ScannedFile, "ctime" | "mtime">): Temporal.Instant =>
  Temporal.Instant.compare(mtime, ctime) < 0 ? mtime : ctime;

/**
 * Collects the `CpapFolder`, the folder scanner, the file version check, the Identification.tgt
 * reader, the `StrHistory`, and the STR.edf writer that an import pass calls.
 */
type ImportSteps = {
  folder: CpapFolder;
  scanner: FolderScanner;
  versions: FileVersions;
  identification: Identification;
  history: StrHistory;
  str: StrWriter;
};

/** Collects the connections, logger, and span that every step of one import pass uses. */
type ImportPass = Pick<ImportTarget, "schema" | "client" | "pool"> & {
  logger: Logger;
  span: Span;
};

/**
 * Groups the plan, file states, and STR.edf that the steps after planning read. `str.days` lists every
 * saved day, including days that the current STR.edf doesn't cover.
 */
type Planned = { plan: NightPlan; states: FileStates; str: StrFile };

type NightOutcomes = { committed: Temporal.PlainDate[]; failed: Temporal.PlainDate[] };

type StrNotReady = { kind: "str_not_ready" };

/** Describes the nights that `loadNights` loaded. `tasks` counts the nights it planned. */
type LoadedNights = { kind: "loaded"; planned: Planned; tasks: number; outcomes: NightOutcomes };

/** Pairs a night's task with its pending outcome from the ingest workers. */
type ComputingNight = { task: NightFiles; outcome: Promise<NightComputed | NightFailed> };

/** Names the data that a database write stores, as the value of the `airway.ingest.write` attribute. */
enum WriteKind {
  Night = "night",
  Str = "str",
}

type OutcomeAttributes = { [ATTR_OUTCOME]: Outcome };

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

// A rebuild fills the percentiles with 6 statements at the same time. This step takes about half as
// long with 6 as with 3, and 9 is only slightly faster. The statement that adds the `samples` key
// uses a seventh connection, and the other tables' statements use an eighth.
const PERCENTILE_PARTS = 6;

/**
 * Runs each statement on its own pooled connection, all at the same time. When one fails, waits for
 * the others to finish before it throws, because after a failure the rebuild drops the schema that
 * they use.
 */
async function runTogether(pool: pg.Pool, statements: readonly string[]): Promise<void> {
  await settleAll(statements.map(async (sql) => await pool.query(sql)));
}

/** Runs the statements one after another, and stops at the first that fails. */
async function runInOrder(pool: pg.Pool, statements: readonly string[]): Promise<void> {
  for (const sql of statements) {
    await pool.query(sql);
  }
}

/** Returns a callback for `HistogramMetric.time` that always sets the `outcome` attribute to `outcome`. */
const outcomeOf = (outcome: Outcome) => (): OutcomeAttributes => ({ [ATTR_OUTCOME]: outcome });

/**
 * Yields each task with its pending outcome, in order, while `ahead` more tasks compute. Each yield
 * starts one more compute, which caps how many results wait for a writer.
 */
function* computeAhead(
  compute: (task: NightFiles) => Promise<NightComputed | NightFailed>,
  tasks: readonly NightFiles[],
  ahead: number,
): Generator<ComputingNight> {
  const start = (task: NightFiles): ComputingNight => ({ task, outcome: compute(task) });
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

/**
 * `Importer.importFolder` throws this error when a rebuild's load stops early, because every writer
 * stopped or because the session that held the advisory lock ended. `nightsLeft` counts the nights
 * that no writer took.
 */
class RebuildStopped extends Error {
  override readonly name = "RebuildStopped";
  readonly kind = "rebuild_stopped";

  constructor(
    readonly nightsLeft: number,
    readonly lockLost: boolean,
  ) {
    super(`rebuild stopped early: ${JSON.stringify({ nightsLeft, lockLost })}`);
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
  private readonly importDuration = new HistogramMetric<OutcomeAttributes>({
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
  private readonly percentilesDuration = new HistogramMetric<OutcomeAttributes>({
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
    private readonly nights: IngestWorkers,
    private readonly steps: ImportSteps,
  ) {}

  /**
   * Runs one import pass into `target.schema` and records the pass's duration. After the nights are
   * loaded, a poll uses `target.client` to recompute the percentiles of the committed nights' weeks
   * and months, or of every week and month when `state.percentilesDue` is true. A rebuild uses
   * connections from `target.pool` to build the indexes, add the foreign keys, and fill every
   * percentile. When STR.edf isn't ready, a pass skips the percentiles, and a rebuild also skips the
   * indexes and foreign keys. When a rebuild's load stops early, `importFolder` throws
   * `RebuildStopped`. `logger` is the logger of the poll or rebuild that runs the pass.
   */
  @Traced()
  async importFolder(target: ImportTarget, logger: Logger): Promise<ImportSummary> {
    const { schema, client, pool } = target;
    const log = logger.child({ module: "Importer", schema });
    const pass: ImportPass = { schema, client, pool, logger: log, span: getCurrentSpan() };

    return await this.importDuration.time(
      async () => {
        const loaded = await this.loadNights(pass, target);

        if (loaded.kind === "str_not_ready") {
          return { planned: 0, committed: 0, failed: [], nightsBeforeStr: null };
        }

        await (target.schema === "derived"
          ? this.recomputePercentiles(pass, target.state, loaded.outcomes.committed)
          : this.finishTables(pass));

        return await this.finishImport(pass, loaded);
      },
      outcomeOf("ok"),
      outcomeOf("error"),
    );
  }

  /**
   * Runs the first steps of an import pass:
   *
   * 1. Scans the CPAP data folder and checks which files are ready.
   * 2. Reads STR.edf, saves its days, and reads every saved day.
   * 3. Plans the nights whose ready files differ from the imported files. A rebuild starts with no
   *    imported files, so it plans every night that has ready files.
   * 4. Computes each planned night on the ingest workers, and writes it.
   *
   * Records a failed night and continues. Returns `str_not_ready` without planning when STR.edf isn't
   * ready, because the planner waits for STR.edf before it plans any night.
   */
  private async loadNights(
    pass: ImportPass,
    target: ImportTarget,
  ): Promise<StrNotReady | LoadedNights> {
    const { scanner, versions } = this.steps;
    const { imported, seen, getFirstSeen } =
      target.schema === "derived"
        ? { imported: target.imported, seen: target.state.seen, getFirstSeen: () => target.now }
        : { imported: [], seen: new Map<string, SeenFile>(), getFirstSeen: getLastChanged };

    const scan = await scanner.scan();

    // Checks the folders before `versions.check` reads and hashes every file. The startup loop retries a
    // failed rebuild every 2 minutes, and each retry would hash them all again. The check after
    // `readStrFile` also requires a used STR.edf day and a file that wasn't rejected.
    if (target.schema === "derived_next") {
      await target.checkNights([...getNightKeys(scan.files)]);
    }

    const states = await versions.check(seen, scan, { now: this.clock(), getFirstSeen, imported });

    if (!states.ready.some(({ kind }) => kind === FileKind.Str)) {
      pass.span.setAttribute(ATTR_AIRWAY_INGEST_NIGHTS_PLANNED, 0);

      return { kind: "str_not_ready" };
    }

    const str = await this.readStrFile(pass);

    if (target.schema === "derived_next") {
      const used = new Set(str.days.flatMap(({ day, used }) => (used ? [day.toString()] : [])));
      // Includes the waiting nights, because a later poll imports them. Leaves out the nights whose
      // files were all rejected.
      const importable = getNightKeys([...states.ready, ...states.waiting]);

      await target.checkNights([...importable.intersection(used)]);
    }

    const plan = planNights(states, imported, str.days);

    return await this.loadPlanned(pass, { plan, states, str });
  }

  /**
   * Runs step 5 of a poll. When `state.percentilesDue` is true, recomputes the percentiles of every
   * period. Otherwise, recomputes only the weeks and months that the `committed` nights fall in. A
   * failure leaves `percentilesDue` true, so the next poll recomputes every period.
   */
  private async recomputePercentiles(
    pass: ImportPass,
    state: PollState,
    committed: readonly Temporal.PlainDate[],
  ): Promise<void> {
    const [first, ...rest] = committed;

    if (!state.percentilesDue && first === undefined) {
      return;
    }

    const nights =
      state.percentilesDue || first === undefined ? "all" : ([first, ...rest] as const);

    state.percentilesDue = true;
    await this.percentilesDuration.time(
      async () => {
        await writePercentiles(pass.client, pass.schema, nights);
      },
      outcomeOf("ok"),
      outcomeOf("error"),
    );
    state.percentilesDue = false;
  }

  /**
   * Builds the indexes of `pass.schema`, adds its foreign keys, and fills `period_percentiles`. A
   * rebuild calls it after `loadNights`. Two sequences run at the same time on pooled connections:
   *
   * - `samples`: builds its indexes at the same time, and then adds its key while the percentile
   *   statements run.
   * - The other tables: adds the `files` key and the `breaths` key, and then builds the `breaths`,
   *   `events`, and `disconnections` indexes.
   *
   * Postgres's locks set the order within a sequence. An index build and a foreign key on one table
   * can't run at the same time, and neither can two foreign keys that reference `segments`. The
   * percentile statements scan `samples` by night, so they run after its indexes exist.
   */
  @Traced()
  private async finishTables(pass: ImportPass): Promise<void> {
    const { pool, schema } = pass;
    const sqlOf = (statements: readonly TableStatement[], samples: boolean): string[] =>
      statements.filter(({ table }) => (table === "samples") === samples).map(({ sql }) => sql);
    const indexes = buildDerivedIndexStatements(schema);
    const keys = buildDerivedKeyStatements(schema);

    const finishSamples = async (): Promise<void> => {
      await runTogether(pool, sqlOf(indexes, true));
      await settleAll([
        runInOrder(pool, sqlOf(keys, true)),
        this.percentilesDuration.time(
          async () => {
            await this.fillPercentiles(pass);
          },
          outcomeOf("ok"),
          outcomeOf("error"),
        ),
      ]);
    };

    await settleAll([
      finishSamples(),
      runInOrder(pool, [...sqlOf(keys, false), ...sqlOf(indexes, false)]),
    ]);
  }

  /** Fills `period_percentiles` by running `PERCENTILE_PARTS` statements at the same time. */
  @Traced()
  private async fillPercentiles({ pool, schema }: ImportPass): Promise<void> {
    const parts = Array.from({ length: PERCENTILE_PARTS }, (_, part) =>
      rebuildPercentilesPart(schema, part, PERCENTILE_PARTS),
    );

    await runTogether(pool, parts);
  }

  /**
   * Runs the last steps of an import pass, after the percentiles are recomputed:
   *
   * 6. Rewrites the STR.edf tables when STR.edf or Identification.tgt changed.
   * 7. Counts the nights older than the first used day in the saved STR.edf days.
   *
   * Sets the status of the pass's span to error when any night failed. When a step fails, the pass
   * stops and throws that step's error.
   */
  private async finishImport(
    pass: ImportPass,
    { planned, tasks, outcomes: { committed, failed } }: LoadedNights,
  ): Promise<ImportSummary> {
    await this.rewriteStrTables(pass, planned);
    const nightsBeforeStr = await this.steps.str.checkHistory(
      pass.client,
      pass.schema,
      planned.str,
    );

    pass.span.setAttributes({
      [ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED]: committed.length,
      [ATTR_AIRWAY_INGEST_NIGHTS_FAILED]: failed.length,
    });

    if (failed.length > 0) {
      pass.span.setStatus({ code: SpanStatusCode.ERROR });
      pass.span.setAttribute(ATTR_ERROR_TYPE, "nights_failed");
    }

    return { planned: tasks, committed: committed.length, failed, nightsBeforeStr };
  }

  /** Reads STR.edf and saves its days. Returns the file with `days` replaced by every saved day. */
  @Traced()
  private async readStrFile({ client }: ImportPass): Promise<StrFile> {
    const { folder, history } = this.steps;
    const bytes = await folder.read("STR.edf");
    const str = readStr(bytes);

    await history.save(client, bytes, str);

    return { ...str, days: await history.read(client) };
  }

  /**
   * Computes and writes the planned nights, except the nights that STR.edf marks unused. Sets
   * two attributes on the pass's span: the number of nights to compute and the number of unused
   * nights.
   */
  private async loadPlanned(pass: ImportPass, planned: Planned): Promise<LoadedNights> {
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

    const outcomes = await this.importNights(pass, tasks);

    return { kind: "loaded", planned, tasks: tasks.length, outcomes };
  }

  /**
   * Computes `tasks` on the ingest workers and writes the resulting nights, up to `WRITERS` at a time.
   * Logs each night that fails and lists it in `failed`.
   *
   * `pass.client` holds airway's advisory lock. When its session ends, each writer stops after its
   * current night, because another process can then take the lock and write to the same tables.
   *
   * When every writer stops early, a poll adds the remaining nights to `failed`, and the next poll
   * plans them again. A rebuild throws `RebuildStopped` instead, because queries would return no data
   * for those nights after the swap. A rebuild that lost the lock also throws `RebuildStopped`.
   */
  private async importNights(
    pass: ImportPass,
    tasks: readonly NightFiles[],
  ): Promise<NightOutcomes> {
    // Computing further ahead made a full rebuild about 15% slower, because the main thread spent its
    // time decoding results.
    const nights = computeAhead(
      async (task) => await this.nights.compute(task),
      tasks,
      this.config.ingestWorkers * 2,
    );
    const outcomes: NightOutcomes = { committed: [], failed: [] };

    const lock = new AbortController();
    const onEnd = (): void => {
      pass.logger.warn("advisory lock lost");
      lock.abort();
    };

    pass.client.once("end", onEnd);

    try {
      const writers = Array.from({ length: Math.min(WRITERS, tasks.length) }, async () => {
        await this.writeNights(pass, nights, outcomes, lock.signal);
      });
      await settleAll(writers);
    } finally {
      pass.client.off("end", onEnd);
    }

    // Writers take nights in order, so the nights that no writer took are at the end of `tasks`.
    const taken = outcomes.committed.length + outcomes.failed.length;
    const left = tasks.slice(taken);

    if (pass.schema === "derived_next" && (left.length > 0 || lock.signal.aborted)) {
      throw new RebuildStopped(left.length, lock.signal.aborted);
    }

    outcomes.failed.push(...left.map(({ night }) => night));

    return outcomes;
  }

  /** Records a computed night's row counts, files read, and step durations. */
  private recordNight(task: NightFiles, night: NightResult): void {
    const rows = {
      segments: night.segments.segments.length,
      sessions: night.segments.sessions.length,
      events: night.scored.events.length,
      disconnections: night.disconnections.length,
      adjustments: night.adjustments.length,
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
  private recordFailure(task: NightFiles, failed: NightFailed): void {
    const failedFile = filesOf(task).find(({ path }) => path === failed.path);

    if (failedFile !== undefined) {
      this.filesRead.increment({
        [ATTR_AIRWAY_FILE_KIND]: failedFile.kind,
        [ATTR_OUTCOME]: "error",
      });
    }
  }

  /**
   * Waits for one night to compute, writes it on `connection`, and records whether it committed. Logs
   * a night that failed to compute or to commit. Returns false when the write fails, so the caller
   * closes `connection`, which may be broken.
   */
  private async writeComputed(
    pass: ImportPass,
    connection: pg.PoolClient,
    { task, outcome }: ComputingNight,
    outcomes: NightOutcomes,
  ): Promise<boolean> {
    const night = task.night.toString();
    const computed = await outcome;

    if (computed.kind === "failed") {
      const { reason, path, error } = computed;
      this.recordFailure(task, computed);
      pass.logger.warn({ night, reason, path, err: error }, "night not imported");
      outcomes.failed.push(task.night);

      return true;
    }

    this.recordNight(task, computed.night);

    try {
      await this.timeWrite(
        WriteKind.Night,
        async () => await writeNight(connection, pass.schema, { task, result: computed.night }),
      );
      outcomes.committed.push(task.night);

      return true;
    } catch (error) {
      pass.logger.warn({ night, reason: getErrorKind(error), err: error }, "night not imported");
      outcomes.failed.push(task.night);

      return false;
    }
  }

  /** Runs `write` and records its duration and outcome. */
  private async timeWrite(kind: WriteKind, write: () => Promise<unknown>): Promise<void> {
    await this.writeDuration.time(
      write,
      () => ({ [ATTR_AIRWAY_INGEST_WRITE]: kind, [ATTR_OUTCOME]: "ok" }),
      () => ({ [ATTR_AIRWAY_INGEST_WRITE]: kind, [ATTR_OUTCOME]: "error" }),
    );
  }

  /**
   * Writes nights from the iterator, one at a time, until the iterator ends or `lock` is aborted. Takes
   * a pooled connection for each night, so when a connection drops, only the night on that connection
   * fails.
   *
   * The writer takes a connection before it takes a night. If the pool can't provide a connection, the
   * writer stops, and the remaining nights stay in the iterator for the other writers.
   */
  private async writeNights(
    pass: ImportPass,
    nights: Iterator<ComputingNight>,
    outcomes: NightOutcomes,
    lock: AbortSignal,
  ): Promise<void> {
    for (;;) {
      let connection: pg.PoolClient;
      try {
        connection = await pass.pool.connect();
      } catch (error) {
        pass.logger.warn({ err: error }, "write connection not opened");

        return;
      }

      let healthy = true;
      try {
        const night = lock.aborted ? undefined : nights.next();

        if (night === undefined || night.done === true) {
          return;
        }

        healthy = await this.writeComputed(pass, connection, night.value, outcomes);
      } finally {
        // `release(true)` closes the connection instead of returning it to the pool.
        connection.release(!healthy);
      }
    }
  }

  /** Rewrites the STR.edf tables when `plan.rewriteStrTables` is set and Identification.tgt is ready. */
  private async rewriteStrTables(pass: ImportPass, { plan, states, str }: Planned): Promise<void> {
    if (
      !plan.rewriteStrTables ||
      !states.ready.some(({ kind }) => kind === FileKind.Identification)
    ) {
      return;
    }

    const files = states.ready.filter(({ night }) => night === null);
    const identification = await this.steps.identification.read();

    await this.timeWrite(
      WriteKind.Str,
      async () =>
        await this.steps.str.write(pass.client, pass.schema, { str, identification, files }),
    );
  }
}
