// Rebuilds every derived table into derived_next while queries keep reading derived, then swaps
// the schemas.
import { err, errAsync, ok, okAsync, ResultAsync, type Result } from "neverthrow";
import type pg from "pg";
import {
  DERIVED_VERSION,
  derivedIndexStatements,
  derivedKeyStatements,
  type TableStatement,
  derivedTables,
} from "@airway/contract/derived/ddl";
import {
  ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED,
  ATTR_AIRWAY_INGEST_NIGHTS_FAILED,
  ATTR_AIRWAY_INGEST_NIGHTS_PLANNED,
} from "../../attributes.ts";
import { withAdvisoryLock, type LockFailure } from "../../db/lock.ts";
import { query, type QueryError } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import type { AppContext } from "../../runtime/context.ts";
import { inSpanAsync } from "../../telemetry.ts";
import {
  finishImport,
  importPass,
  type ImportPass,
  loadNights,
  type ImportError,
  type ImportSummary,
} from "./import.ts";
import { rebuildPercentilesPart } from "@airway/contract/derived/percentiles";
import { DERIVED_SCHEMA_HASH } from "../tables/meta.ts";
import { ImportMetrics, timed, type Outcome } from "../metrics.ts";
import { FolderScanner, type Scan, type ScannedFile, type ScanError } from "../files/scan.ts";

type NightsDropped = { kind: "nights_dropped"; count: number };
type RefusedRebuild = NightsDropped | { kind: "str_not_ready" } | { kind: "nothing_imported" };
/** Lists the ways a rebuild can fail. */
export type RebuildError = LockFailure | ImportError | RefusedRebuild | QueryError;

/**
 * Returns `nights_dropped` when a rebuild would delete `count` nights whose folders are gone,
 * unless `allowDroppedNights` is true.
 */
export function checkDropped(
  count: number,
  allowDroppedNights: boolean,
): Result<void, NightsDropped> {
  return count > 0 && !allowDroppedNights ? err({ kind: "nights_dropped", count }) : ok(undefined);
}

/**
 * Decides whether a rebuild's import can replace `derived`. Returns `str_not_ready` when STR.edf
 * wasn't ready, and `nothing_imported` when the import committed none of its planned nights.
 * Swapping in either import would empty the tables that queries read.
 */
export function checkImport(summary: ImportSummary): Result<ImportSummary, RefusedRebuild> {
  if (summary.nightsBeforeStr === null) {
    return err({ kind: "str_not_ready" });
  }

  if (summary.planned > 0 && summary.committed === 0) {
    return err({ kind: "nothing_imported" });
  }

  return ok(summary);
}

// Counts the nights in derived whose DATALOG folder is missing from the scan. Returns 0 when
// derived.nights doesn't exist yet.
function droppedNights(client: pg.ClientBase, scan: Scan): ResultAsync<number, QueryError> {
  const folders = [
    ...new Set(scan.files.flatMap(({ night }) => (night === null ? [] : [night.toString()]))),
  ];

  return query<{ exists: boolean }>(
    client,
    "select to_regclass('derived.nights') is not null as exists",
  ).andThen(({ rows }) =>
    rows[0]?.exists === true
      ? query<{ n: number }>(
          client,
          "select count(*)::int as n from derived.nights where not (night = any($1::date[]))",
          [folders],
        ).map((result) => result.rows[0]?.n ?? 0)
      : okAsync(0),
  );
}

/**
 * Fails with `nights_dropped` when the rebuild would delete nights. Otherwise drops any derived_old
 * or derived_next that a crashed rebuild left behind, and creates derived_next's tables.
 */
function prepare(
  ctx: AppContext,
  client: pg.ClientBase,
  allowDroppedNights: boolean,
): ResultAsync<void, ScanError | QueryError | NightsDropped> {
  return new FolderScanner(ctx.config)
    .scan()
    .andThen((scan) => droppedNights(client, scan))
    .andThen((count) => checkDropped(count, allowDroppedNights))
    .andThen(() =>
      query(
        client,
        `drop schema if exists derived_old cascade;
         drop schema if exists derived_next cascade;
         ${derivedTables("derived_next")}`,
      ),
    )
    .map(() => undefined);
}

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

// A rebuild fills the percentiles with 3 statements at the same time. The `samples` key uses a
// fourth connection and the other tables' statements use a fifth, which matches the 5 connections
// that the night writes use.
const PERCENTILE_PARTS = 3;

const NEXT = "derived_next";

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
 * Builds derived_next's indexes, adds its foreign keys, and fills `period_percentiles`, after the
 * nights are loaded. Two sequences run at the same time on pooled connections:
 *
 * - `samples`: builds its indexes at the same time, and then adds its key while the percentile statements
 *   run.
 * - The other tables: adds the `files` key and the `breaths` key, and then builds the `breaths` and
 *   `events` indexes.
 *
 * Postgres's locks set the order within a sequence. An index build and a foreign key on one table
 * can't run at the same time, and neither can two foreign keys that reference `segments`. The
 * percentile statements scan `samples` by night, so they run after its indexes exist.
 */
function finishTables(pass: ImportPass): ResultAsync<void, QueryError> {
  const { pool, metrics } = pass;
  const sqlOf = (statements: readonly TableStatement[], samples: boolean): string[] =>
    statements.filter(({ table }) => (table === "samples") === samples).map(({ sql }) => sql);
  const indexes = derivedIndexStatements(NEXT);
  const keys = derivedKeyStatements(NEXT);
  const percentiles = Array.from({ length: PERCENTILE_PARTS }, (_, part) =>
    rebuildPercentilesPart(NEXT, part, PERCENTILE_PARTS),
  );
  const record = (outcome: Outcome, seconds: number): void => {
    metrics.recomputedPercentiles(outcome, seconds);
  };

  return inSpanAsync("ingest.finish_tables", () =>
    ResultAsync.combine([
      together(pool, sqlOf(indexes, true)).andThen(() =>
        ResultAsync.combine([
          inOrder(pool, sqlOf(keys, true)),
          timed(record, () =>
            inSpanAsync("ingest.write_percentiles", () => together(pool, percentiles)),
          ),
        ]),
      ),
      inOrder(pool, [...sqlOf(keys, false), ...sqlOf(indexes, false)]),
    ]).map(() => undefined),
  );
}

/**
 * Loads the folder's nights into derived_next, runs `finishTables`, and finishes the import. Fails
 * when the import would empty the tables. Otherwise writes the meta row.
 *
 * `finishTables` runs on pooled connections, outside the session that holds the advisory lock.
 * `load` waits for `finishTables`, so the rebuild still holds the lock while those statements run.
 */
function load(
  ctx: AppContext,
  { client, pool }: { client: pg.ClientBase; pool: pg.Pool },
): ResultAsync<ImportSummary, ImportError | RefusedRebuild | QueryError> {
  return importPass(
    ctx,
    { client, pool, schema: NEXT },
    new ImportMetrics(),
    (pass): ResultAsync<ImportSummary, ImportError> =>
      loadNights(pass, { imported: [], seen: new Map(), since: lastChanged })
        .andThen((loaded) => finishTables(pass).map(() => loaded))
        .andThen((loaded) => finishImport(pass, loaded)),
  )
    .andThen((summary): Result<ImportSummary, RefusedRebuild> => checkImport(summary))
    .andThen((summary) =>
      query(
        client,
        "insert into derived_next.meta (derived_version, schema_hash, built_at) values ($1, $2, $3)",
        [DERIVED_VERSION, DERIVED_SCHEMA_HASH, ctx.clock().toString()],
      ).map(() => summary),
    );
}

// Ignores a failed drop, because each rebuild drops a leftover derived_next before it imports.
const discardNext = (client: pg.ClientBase): ResultAsync<void, never> =>
  query(client, "drop schema if exists derived_next cascade")
    .map(() => undefined)
    .orElse(() => okAsync(undefined));

/** Renames derived to derived_old and derived_next to derived in one statement, then drops derived_old. */
function swap(client: pg.ClientBase, logger: Logger): ResultAsync<void, QueryError> {
  return query(
    client,
    `do $$ begin
       if to_regnamespace('derived') is not null then
         alter schema derived rename to derived_old;
       end if;
       alter schema derived_next rename to derived;
     end $$`,
  ).andThen(() =>
    query(client, "drop schema if exists derived_old cascade")
      .map(() => undefined)
      .orElse((error) => {
        // The swap committed, so the rebuild succeeded. The next rebuild drops derived_old.
        logger.warn({ error }, "derived_old not dropped");

        return okAsync(undefined);
      }),
  );
}

/**
 * Rebuilds the derived tables from the CPAP data folder and swaps them in, holding airway's
 * advisory lock for the whole run. It waits up to `lockTimeout` for the lock.
 *
 * 1. Fails with `nights_dropped` when derived has nights whose folders are missing from the scan,
 *    unless `allowDroppedNights` is true.
 * 2. Drops any derived_old or derived_next that a crashed rebuild left behind, and creates
 *    derived_next's tables.
 * 3. Loads the folder's nights into derived_next. A file whose `lastChanged` time is more than 2
 *    minutes old is ready at once.
 * 4. Builds the indexes, adds the foreign keys, and fills the percentiles on pooled connections,
 *    then rewrites the STR.edf tables.
 * 5. Fails with `str_not_ready` or `nothing_imported` when the import would empty the tables.
 *    Otherwise writes the meta row.
 * 6. Renames derived to derived_old and derived_next to derived in one statement, then drops
 *    derived_old. The drop waits until queries on the old tables finish.
 *
 * On a failure before the swap, it drops derived_next, and derived keeps serving.
 */
export function rebuild(
  ctx: AppContext,
  pool: pg.Pool,
  {
    allowDroppedNights,
    lockTimeout,
  }: { allowDroppedNights: boolean; lockTimeout: Temporal.Duration },
): ResultAsync<ImportSummary, RebuildError> {
  const logger = ctx.logger.child({ module: "ingest.rebuild" });

  return inSpanAsync("ingest.rebuild", (span) =>
    withAdvisoryLock(pool, { kind: "wait", timeout: lockTimeout }, (client) =>
      prepare(ctx, client, allowDroppedNights)
        .andThen(() => load(ctx, { client, pool }))
        .orElse((error) => discardNext(client).andThen(() => errAsync(error)))
        .andThen((summary) => swap(client, logger).map(() => summary)),
    ).map((summary) => {
      span.setAttributes({
        [ATTR_AIRWAY_INGEST_NIGHTS_PLANNED]: summary.planned,
        [ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED]: summary.committed,
        [ATTR_AIRWAY_INGEST_NIGHTS_FAILED]: summary.failed.length,
      });
      logger.info({ ...summary, failed: summary.failed.map(String) }, "derived rebuilt");

      return summary;
    }),
  );
}
