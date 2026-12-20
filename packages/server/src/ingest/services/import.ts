// Runs one import pass over the CPAP data folder, for polls and rebuilds.
import type { Span } from "@opentelemetry/api";
import { errAsync, okAsync, ResultAsync } from "neverthrow";
import type pg from "pg";
import type { DerivedSchema } from "@airway/contract/derived/ddl";
import { FileKind } from "@airway/contract/derived/values";
import {
  ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED,
  ATTR_AIRWAY_INGEST_NIGHTS_FAILED,
  ATTR_AIRWAY_INGEST_NIGHTS_PLANNED,
  ATTR_AIRWAY_INGEST_NIGHTS_UNUSED,
} from "../../attributes.ts";
import { query, type QueryError } from "../../db/query.ts";
import type { WriteError } from "../../db/transaction.ts";
import type { Logger } from "../../logger.ts";
import type { AppContext } from "../../runtime/context.ts";
import { inSpanAsync, type Tagged } from "../../telemetry.ts";
import { EdfFiles, type EdfFileError } from "../files/edf.ts";
import { Identification, type ReadIdentificationError } from "../files/identification.ts";
import { ImportMetrics, timed, WriteKind, type Outcome } from "../metrics.ts";
import type { NightResult } from "../night/night.ts";
import { planNights, planTasks, type NightPlan } from "../night/planner.ts";
import type { NightPool, NightPoolError } from "../night/pool.ts";
import { readCpapFile } from "../files/read.ts";
import type { SeenFile } from "../files/readiness.ts";
import { FolderScanner, type ScanError, type ScannedFile } from "../files/scan.ts";
import type { NightFiles } from "../night/segments.ts";
import { readStr, type StrFile } from "../files/str.ts";
import { FileVersions, type FileStates, type ImportedFile } from "../files/versions.ts";
import { StrWriter } from "../tables/write-str.ts";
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

export type ImportError =
  | ScanError
  | EdfFileError
  | ReadIdentificationError
  | WriteError
  | QueryError;

/** Collects the context, connections, and telemetry that every step of one import pass reads. */
export type ImportPass = {
  ctx: AppContext;
  client: pg.ClientBase;
  pool: pg.Pool;
  schema: DerivedSchema;
  metrics: ImportMetrics;
  logger: Logger;
  span: Span;
};

/** Groups the plan, file states, and STR.edf that the steps after planning read. */
type Planned = { plan: NightPlan; states: FileStates; str: StrFile };

type NightOutcomes = { committed: Temporal.PlainDate[]; failed: Temporal.PlainDate[] };

/** Describes what `loadNights` did. `tasks` counts the nights it planned. */
export type LoadedNights =
  | { kind: "str_not_ready" }
  | { kind: "loaded"; planned: Planned; tasks: number; outcomes: NightOutcomes };

/** Pairs a night's task with the night pool's pending result for it. */
type ComputingNight = { task: NightFiles; result: ResultAsync<NightResult, NightPoolError> };

// A full rebuild loads its nights about 5 s faster on 4 write connections than on 2. Writing on 6
// takes as long as on 4, because the main thread, which encodes the rows, is then the bottleneck.
const WRITERS = 4;

const readStrFile = (ctx: Pick<AppContext, "config">): ResultAsync<StrFile, EdfFileError> =>
  inSpanAsync("ingest.read_str", () =>
    readCpapFile(ctx.config, "STR.edf").andThen((bytes) =>
      readStr(bytes).mapErr((error): EdfFileError => ({ ...error, path: "STR.edf" })),
    ),
  );

/**
 * Yields each task with its pending result, in order, while `ahead` more tasks compute. Each yield
 * starts one more compute, which caps how many results wait for a writer.
 */
function* computeAhead(
  nightPool: Pick<NightPool, "run">,
  tasks: readonly NightFiles[],
  ahead: number,
): Generator<ComputingNight> {
  const run = (task: NightFiles): ComputingNight => ({ task, result: nightPool.run(task) });
  const queue = tasks.slice(0, ahead).map(run);
  let started = queue.length;

  for (let night = queue.shift(); night !== undefined; night = queue.shift()) {
    const following = tasks[started];

    if (following !== undefined) {
      queue.push(run(following));
      started += 1;
    }

    yield night;
  }
}

/** Writes one computed night on `connection` and records whether it committed. */
async function writeComputed(
  pass: ImportPass,
  connection: pg.PoolClient,
  { task, result }: ComputingNight,
  outcomes: NightOutcomes,
): Promise<void> {
  const record = (outcome: Outcome, seconds: number): void => {
    pass.metrics.wrote(WriteKind.Night, outcome, seconds);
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
async function writeNights(
  pass: ImportPass,
  nights: Iterator<ComputingNight>,
  outcomes: NightOutcomes,
): Promise<void> {
  await ResultAsync.fromPromise(pass.pool.connect(), (cause) => cause).match(
    async (connection) => {
      try {
        for (let night = nights.next(); night.done !== true; night = nights.next()) {
          await writeComputed(pass, connection, night.value, outcomes);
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

/**
 * Computes `tasks` in the night pool and writes them on one pooled connection per task, up
 * to `WRITERS` connections. Logs each night that fails and lists it in `failed`.
 */
async function importNights(
  pass: ImportPass,
  tasks: readonly NightFiles[],
): Promise<NightOutcomes> {
  // Computing further ahead made a full rebuild about 15% slower, because the main thread spent its
  // time decoding results.
  const nights = computeAhead(pass.ctx.nightPool, tasks, pass.ctx.config.ingestWorkers * 2);
  const outcomes: NightOutcomes = { committed: [], failed: [] };

  const writers = Array.from({ length: Math.min(WRITERS, tasks.length) }, async () => {
    await writeNights(pass, nights, outcomes);
  });
  await Promise.all(writers);

  // Writers take nights in order. When no write connection opens, the remaining nights count as
  // failed.
  const handled = outcomes.committed.length + outcomes.failed.length;
  outcomes.failed.push(...tasks.slice(handled).map(({ night }) => night));

  return outcomes;
}

/**
 * Runs step 4 of an import pass: recomputes the period percentiles of the committed nights
 * in `loaded`. If that fails, deletes those nights' `files` rows so the next poll imports them again
 * and retries.
 */
export function recomputePercentiles(
  pass: ImportPass,
  loaded: LoadedNights,
): ResultAsync<void, WriteError> {
  const committed = loaded.kind === "loaded" ? loaded.outcomes.committed : [];
  const [first, ...rest] = committed;

  if (first === undefined) {
    return okAsync(undefined);
  }

  const record = (outcome: Outcome, seconds: number): void => {
    pass.metrics.recomputedPercentiles(outcome, seconds);
  };

  const forget = (error: WriteError): ResultAsync<void, WriteError> =>
    query(pass.client, `delete from ${pass.schema}.files where night = any($1::date[])`, [
      committed.map(String),
    ])
      .mapErr(({ cause }) => {
        pass.logger.error({ err: cause }, "files rows not deleted; percentiles stay stale");

        return error;
      })
      .andThen(() => errAsync(error));

  return timed(record, () => writePercentiles(pass.client, pass.schema, [first, ...rest])).orElse(
    forget,
  );
}

/** Rewrites the STR.edf tables when `plan.rewriteStrTables` is set and Identification.tgt is ready. */
function rewriteStrTables(
  pass: ImportPass,
  { plan, states, str }: Planned,
): ResultAsync<void, ReadIdentificationError | WriteError> {
  if (
    !plan.rewriteStrTables ||
    !states.ready.some(({ kind }) => kind === FileKind.Identification)
  ) {
    return okAsync(undefined);
  }

  const record = (outcome: Outcome, seconds: number): void => {
    pass.metrics.wrote(WriteKind.Str, outcome, seconds);
  };

  const files = states.ready.filter(({ night }) => night === null);

  return new Identification(pass.ctx.config)
    .read()
    .andThen((identification) =>
      timed(record, () =>
        new StrWriter(pass.ctx.logger).write(pass.client, pass.schema, {
          str,
          identification,
          files,
        }),
      ),
    )
    .map(() => undefined);
}

/** Computes and writes the planned nights. */
function loadPlanned(pass: ImportPass, planned: Planned): ResultAsync<LoadedNights, never> {
  const { plan, states, str } = planned;
  const { tasks, unused } = planTasks(plan.nights, states, str.days, pass.ctx.config.timeZone);

  if (unused.length > 0) {
    pass.logger.debug({ nights: unused.map(String) }, "nights unused in STR.edf");
  }

  pass.metrics.nightsUnused(unused.length);
  pass.span.setAttributes({
    [ATTR_AIRWAY_INGEST_NIGHTS_PLANNED]: tasks.length,
    [ATTR_AIRWAY_INGEST_NIGHTS_UNUSED]: unused.length,
  });

  return ResultAsync.fromSafePromise(importNights(pass, tasks)).map((outcomes): LoadedNights => ({
    kind: "loaded",
    planned,
    tasks: tasks.length,
    outcomes,
  }));
}

/**
 * Runs the first steps of an import pass:
 *
 * 1. Scans the CPAP data folder and checks each file's version against `seen`. `since` returns the
 *    time at which a new version counts as first seen.
 * 2. Plans the nights whose ready files differ from `imported`.
 * 3. Reads STR.edf, computes each planned night in the night pool, and writes it.
 *
 * Records a failed night and continues. Returns `str_not_ready` without planning when STR.edf isn't
 * ready, because the planner waits for STR.edf before it plans any night.
 */
export function loadNights(
  pass: ImportPass,
  {
    imported,
    seen,
    since,
  }: {
    imported: readonly ImportedFile[];
    seen: Map<string, SeenFile>;
    since: (file: ScannedFile) => Temporal.Instant;
  },
): ResultAsync<LoadedNights, ImportError> {
  const { ctx } = pass;
  const versions = new FileVersions(ctx.config, new EdfFiles(ctx.config, ctx.logger), ctx.logger);

  return new FolderScanner(ctx.config)
    .scan()
    .andThen((scan) => versions.check(seen, scan, { now: ctx.clock(), since, imported }))
    .andThen((states): ResultAsync<LoadedNights, ImportError> => {
      if (!states.ready.some(({ kind }) => kind === FileKind.Str)) {
        pass.span.setAttribute(ATTR_AIRWAY_INGEST_NIGHTS_PLANNED, 0);

        return okAsync({ kind: "str_not_ready" });
      }

      const plan = planNights(states, imported);

      return readStrFile(ctx).andThen((str) => loadPlanned(pass, { plan, states, str }));
    });
}

/**
 * Runs the last steps of an import pass, after the percentiles are recomputed:
 *
 * 5. Rewrites the STR.edf tables when STR.edf or Identification.tgt changed.
 * 6. Counts the nights older than STR.edf's first used day.
 *
 * When a step fails, the pass stops and returns that step's error.
 */
export function finishImport(
  pass: ImportPass,
  loaded: LoadedNights,
): ResultAsync<ImportSummary, ImportError> {
  if (loaded.kind === "str_not_ready") {
    return okAsync({ planned: 0, committed: 0, failed: [], nightsBeforeStr: null });
  }

  const { planned, tasks, outcomes } = loaded;
  const { committed, failed } = outcomes;

  return rewriteStrTables(pass, planned)
    .andThen(() =>
      new StrWriter(pass.ctx.logger).checkHistory(pass.client, pass.schema, planned.str),
    )
    .map((nightsBeforeStr) => {
      pass.span.setAttributes({
        [ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED]: committed.length,
        [ATTR_AIRWAY_INGEST_NIGHTS_FAILED]: failed.length,
      });

      return { planned: tasks, committed: committed.length, failed, nightsBeforeStr };
    });
}

/**
 * Runs `run` as one import pass into `target.schema`. Opens an `ingest.import` span around `run`
 * and records the pass's duration in `metrics`.
 */
export function importPass<E extends Tagged>(
  ctx: AppContext,
  target: { client: pg.ClientBase; pool: pg.Pool; schema: DerivedSchema },
  metrics: ImportMetrics,
  run: (pass: ImportPass) => ResultAsync<ImportSummary, E>,
): ResultAsync<ImportSummary, E> {
  const logger = ctx.logger.child({ module: "ingest.import", schema: target.schema });
  const record = (outcome: Outcome, seconds: number): void => {
    metrics.imported(outcome, seconds);
  };

  return timed(record, () =>
    inSpanAsync("ingest.import", (span) => run({ ctx, ...target, metrics, logger, span })),
  );
}

/**
 * Runs one import pass into `target.schema` by calling `loadNights`, `recomputePercentiles`, and
 * `finishImport`. A poll calls it. A rebuild calls `loadNights` and `finishImport` itself, because
 * between them it builds the indexes and fills the percentiles on several connections.
 */
export function importFolder(
  ctx: AppContext,
  target: { client: pg.ClientBase; pool: pg.Pool; schema: DerivedSchema },
  state: {
    imported: readonly ImportedFile[];
    seen: Map<string, SeenFile>;
    since: (file: ScannedFile) => Temporal.Instant;
  },
  metrics: ImportMetrics,
): ResultAsync<ImportSummary, ImportError> {
  return importPass(ctx, target, metrics, (pass) =>
    loadNights(pass, state)
      .andThen((loaded) => recomputePercentiles(pass, loaded).map(() => loaded))
      .andThen((loaded) => finishImport(pass, loaded)),
  );
}
