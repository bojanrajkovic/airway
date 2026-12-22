// Rebuilds every derived table into derived_next while queries keep reading derived, then swaps
// the schemas.
import { err, errAsync, ok, ResultAsync, type Result } from "neverthrow";
import type pg from "pg";
import {
  ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED,
  ATTR_AIRWAY_INGEST_NIGHTS_FAILED,
  ATTR_AIRWAY_INGEST_NIGHTS_PLANNED,
} from "../../attributes.ts";
import { withAdvisoryLock, type LockFailure } from "../../db/lock.ts";
import { thrown, type ThrownError } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import type { Importer, ImportSummary } from "./import.ts";
import {
  countDroppedNights,
  discardNext,
  prepareNext,
  swapNext,
  writeMeta,
} from "../tables/meta.ts";
import type { FolderScanner } from "../files/scan.ts";

type NightsDropped = { kind: "nights_dropped"; count: number };
type RefusedRebuild = NightsDropped | { kind: "str_not_ready" } | { kind: "nothing_imported" };
/** Lists the ways a rebuild can fail. */
export type RebuildError = LockFailure | RefusedRebuild | ThrownError;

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

/**
 * Fails with `nights_dropped` when the rebuild would delete nights. Otherwise drops any derived_old
 * or derived_next that a crashed rebuild left behind, and creates derived_next's tables.
 */
function prepare(
  scanner: Pick<FolderScanner, "scan">,
  client: pg.ClientBase,
  allowDroppedNights: boolean,
): ResultAsync<void, ThrownError | NightsDropped> {
  return ResultAsync.fromPromise(scanner.scan(), thrown)
    .andThen(({ files }) => {
      const folders = files.flatMap(({ night }) => (night === null ? [] : [night.toString()]));

      return ResultAsync.fromPromise(countDroppedNights(client, [...new Set(folders)]), thrown);
    })
    .andThen((count) => checkDropped(count, allowDroppedNights))
    .andThen(() => ResultAsync.fromPromise(prepareNext(client), thrown));
}

/**
 * Rebuilds the derived tables from the CPAP data folder and swaps them in. Every statement runs on
 * the write pool.
 */
export class Rebuilder {
  private readonly log: Logger;

  /** The rebuild logs through a child of `logger` and passes `logger` itself to the importer. */
  constructor(
    private readonly logger: Logger,
    private readonly clock: () => Temporal.Instant,
    private readonly write: pg.Pool,
    private readonly scanner: Pick<FolderScanner, "scan">,
    private readonly importer: Pick<Importer, "importFolder">,
  ) {
    this.log = logger.child({ module: "Rebuilder" });
  }

  /**
   * Rebuilds the derived tables and swaps them in, holding airway's advisory lock for the whole
   * run. It waits up to `lockTimeout` for the lock.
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
   *    derived_old. The drop waits until the primary's queries on the old tables finish.
   *
   * On a failure before the swap, it drops derived_next, and derived keeps serving.
   */
  @Traced()
  run({
    allowDroppedNights,
    lockTimeout,
  }: {
    allowDroppedNights: boolean;
    lockTimeout: Temporal.Duration;
  }): ResultAsync<ImportSummary, RebuildError> {
    const span = currentSpan();

    return withAdvisoryLock(this.write, { kind: "wait", timeout: lockTimeout }, (client) =>
      prepare(this.scanner, client, allowDroppedNights)
        .andThen(() => this.load(client))
        .orElse((error) =>
          ResultAsync.fromPromise(discardNext(client, this.log), thrown).andThen(() =>
            errAsync(error),
          ),
        )
        .andThen((summary) =>
          ResultAsync.fromPromise(swapNext(client, this.log), thrown).map(() => summary),
        ),
    ).map((summary) => {
      span.setAttributes({
        [ATTR_AIRWAY_INGEST_NIGHTS_PLANNED]: summary.planned,
        [ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED]: summary.committed,
        [ATTR_AIRWAY_INGEST_NIGHTS_FAILED]: summary.failed.length,
      });
      this.log.info({ ...summary, failed: summary.failed.map(String) }, "derived rebuilt");

      return summary;
    });
  }

  /**
   * Imports the folder into derived_next. Fails when the import would empty the tables. Otherwise
   * writes the meta row.
   *
   * Some of the import's statements run on pooled connections, outside the session that holds the
   * advisory lock. `load` waits for those statements, so the rebuild still holds the lock while they
   * run.
   */
  private load(client: pg.ClientBase): ResultAsync<ImportSummary, RefusedRebuild | ThrownError> {
    return ResultAsync.fromPromise(
      this.importer.importFolder({ schema: "derived_next", client, pool: this.write }, this.logger),
      thrown,
    )
      .andThen((summary): Result<ImportSummary, RefusedRebuild> => checkImport(summary))
      .andThen((summary) =>
        ResultAsync.fromPromise(writeMeta(client, this.clock()), thrown).map(() => summary),
      );
  }
}
