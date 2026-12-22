// Rebuilds every derived table into derived_next while queries keep reading derived, then swaps
// the schemas.
import type pg from "pg";
import {
  ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED,
  ATTR_AIRWAY_INGEST_NIGHTS_FAILED,
  ATTR_AIRWAY_INGEST_NIGHTS_PLANNED,
} from "../../attributes.ts";
import { withAdvisoryLock, type LockUnavailable } from "../../db/lock.ts";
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
type UnusableImport = { kind: "str_not_ready" } | { kind: "nothing_imported" };
type Refusal = NightsDropped | UnusableImport | LockUnavailable;

/**
 * `Rebuilder.run` throws this error when a check stops the rebuild before the swap, or when the
 * lock wait times out. The message contains `reason` as JSON.
 */
export class RebuildRefused extends Error {
  override readonly name = "RebuildRefused";
  readonly kind: Refusal["kind"];

  constructor(readonly reason: Refusal) {
    super(`rebuild refused: ${JSON.stringify(reason)}`);
    this.kind = reason.kind;
  }
}

/**
 * Returns `nights_dropped` when a rebuild would delete `count` nights whose folders are gone,
 * unless `allowDroppedNights` is true. Returns null when the rebuild can continue.
 */
export function checkDropped(count: number, allowDroppedNights: boolean): NightsDropped | null {
  return count > 0 && !allowDroppedNights ? { kind: "nights_dropped", count } : null;
}

/**
 * Decides whether a rebuild's import can replace `derived`. Returns `str_not_ready` when STR.edf
 * wasn't ready, and `nothing_imported` when the import committed none of its planned nights.
 * Swapping in either import would empty the tables that queries read. Returns null when the import
 * can replace `derived`.
 */
export function checkImport(summary: ImportSummary): UnusableImport | null {
  if (summary.nightsBeforeStr === null) {
    return { kind: "str_not_ready" };
  }

  return summary.planned > 0 && summary.committed === 0 ? { kind: "nothing_imported" } : null;
}

/**
 * Throws a `RebuildRefused` when the rebuild would delete nights. Otherwise drops any derived_old
 * or derived_next that a crashed rebuild left behind, and creates derived_next's tables.
 */
async function prepare(
  scanner: Pick<FolderScanner, "scan">,
  client: pg.ClientBase,
  allowDroppedNights: boolean,
): Promise<void> {
  const { files } = await scanner.scan();
  const folders = files.flatMap(({ night }) => (night === null ? [] : [night.toString()]));
  const count = await countDroppedNights(client, [...new Set(folders)]);
  const dropped = checkDropped(count, allowDroppedNights);

  if (dropped !== null) {
    throw new RebuildRefused(dropped);
  }

  await prepareNext(client);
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
   *    minutes old is ready at once. Fails with `rebuild_stopped` when every writer stops
   *    before the load finishes, or when the session that holds the lock ends.
   * 4. Builds the indexes, adds the foreign keys, and fills the percentiles on pooled connections,
   *    then rewrites the STR.edf tables.
   * 5. Fails with `str_not_ready` or `nothing_imported` when the import would empty the tables.
   *    Otherwise writes the meta row.
   * 6. Renames derived to derived_old and derived_next to derived in one statement, then drops
   *    derived_old. The drop waits until the primary's queries on the old tables finish.
   *
   * On a failure before the swap, it drops derived_next, and derived keeps serving. When a step
   * fails, it rethrows the step's error. When a check stops the rebuild or the lock wait times out,
   * it throws a `RebuildRefused`.
   */
  @Traced()
  async run({
    allowDroppedNights,
    lockTimeout,
  }: {
    allowDroppedNights: boolean;
    lockTimeout: Temporal.Duration;
  }): Promise<ImportSummary> {
    const span = currentSpan();

    const summary = await withAdvisoryLock(
      this.write,
      { kind: "wait", timeout: lockTimeout },
      async (client) => {
        const loaded = await this.build(client, allowDroppedNights);
        await swapNext(client, this.log);

        return loaded;
      },
    );

    if ("kind" in summary) {
      throw new RebuildRefused(summary);
    }

    span.setAttributes({
      [ATTR_AIRWAY_INGEST_NIGHTS_PLANNED]: summary.planned,
      [ATTR_AIRWAY_INGEST_NIGHTS_COMMITTED]: summary.committed,
      [ATTR_AIRWAY_INGEST_NIGHTS_FAILED]: summary.failed.length,
    });
    this.log.info({ ...summary, failed: summary.failed.map(String) }, "derived rebuilt");

    return summary;
  }

  /**
   * Creates and loads derived_next. When a step fails, it drops derived_next and rethrows the error.
   */
  private async build(client: pg.ClientBase, allowDroppedNights: boolean): Promise<ImportSummary> {
    try {
      await prepare(this.scanner, client, allowDroppedNights);

      return await this.load(client);
    } catch (error) {
      await discardNext(client, this.log);

      throw error;
    }
  }

  /**
   * Imports the folder into derived_next. Fails when the import would empty the tables. Otherwise
   * writes the meta row.
   *
   * Some of the import's statements run on pooled connections, outside the session that holds the
   * advisory lock. `load` waits for those statements, so the rebuild still holds the lock while they
   * run.
   */
  private async load(client: pg.ClientBase): Promise<ImportSummary> {
    const summary = await this.importer.importFolder(
      { schema: "derived_next", client, pool: this.write },
      this.logger,
    );
    const unusable = checkImport(summary);

    if (unusable !== null) {
      throw new RebuildRefused(unusable);
    }

    await writeMeta(client, this.clock());

    return summary;
  }
}
