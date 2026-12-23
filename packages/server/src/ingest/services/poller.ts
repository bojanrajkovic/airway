// Polls the CPAP data folder and imports what changed into derived.
import { DERIVED_VERSION } from "@airway/derived/ddl";
import { SpanStatusCode } from "@opentelemetry/api";
import type pg from "pg";
import { ATTR_AIRWAY_INGEST_POLL_OUTCOME, ATTR_ERROR_TYPE } from "../../attributes.ts";
import { withAdvisoryLock, type LockUnavailable } from "../../db/lock.ts";
import { getErrorKind } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import { GaugeMetric } from "../../metrics.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";
import type { Importer, ImportSummary, PollState } from "./import.ts";
import { readMeta, type StoredMeta } from "../tables/meta.ts";
import type { ImportedFile } from "../files/versions.ts";

/** Defines the wait between the end of one poll and the start of the next. */
export const POLL_INTERVAL = Temporal.Duration.from({ minutes: 5 });
/**
 * Defines the wait before the next poll after a poll that ended as `skipped`. It's short because the
 * notes migrations can hold the lock during the first poll after a restart, and waiting for
 * `POLL_INTERVAL` would delay the first import by 5 minutes.
 */
export const LOCK_RETRY_INTERVAL = Temporal.Duration.from({ seconds: 10 });

type UnusableDerived = { kind: "version_mismatch"; stored: number } | { kind: "derived_empty" };

/**
 * Decides whether a poll can import into derived. Returns `version_mismatch` when derived.meta
 * stores another `DERIVED_VERSION`, as it does after a newer pod's rebuild during a rolling update.
 * Returns `derived_empty` when derived.meta is missing or has no row, and null when the poll can
 * import.
 */
export function checkMeta(meta: StoredMeta): UnusableDerived | null {
  if (meta.kind !== "present") {
    return { kind: "derived_empty" };
  }

  return meta.version === DERIVED_VERSION
    ? null
    : { kind: "version_mismatch", stored: meta.version };
}

/** Resolves to the summary of an import pass that read STR.edf. */
type StrSummary = ImportSummary & { nightsBeforeStr: number };

type PollFailed = { kind: "error" };

/**
 * Says how a poll ended:
 *
 * - `ok`: `importFolder` committed every planned night.
 * - `failed`: `importFolder` finished and listed at least one night in `summary.failed`.
 * - `waiting`: STR.edf wasn't ready, so the planner deferred every night.
 * - `skipped`: another session held the advisory lock.
 * - `version_mismatch`: derived.meta stored another `DERIVED_VERSION`, so the poll skipped the import.
 * - `derived_empty`: derived.meta was missing or had no row, so the poll skipped the import.
 * - `error`: a step threw an error, which `Poller.poll` logged.
 */
export type PollOutcome =
  | { kind: "ok"; summary: StrSummary }
  | { kind: "failed"; summary: StrSummary }
  | { kind: "waiting" }
  | { kind: "skipped" }
  | PollFailed
  | UnusableDerived;

/**
 * Converts the result of a poll's `withAdvisoryLock` call to the poll's outcome. Returns `skipped`
 * for `lock_unavailable`, and returns `version_mismatch` and `derived_empty` unchanged.
 */
export function toPollOutcome(
  result: ImportSummary | LockUnavailable | UnusableDerived,
): Exclude<PollOutcome, PollFailed> {
  if ("kind" in result) {
    return result.kind === "lock_unavailable" ? { kind: "skipped" } : result;
  }

  const { nightsBeforeStr, ...rest } = result;

  if (nightsBeforeStr === null) {
    return { kind: "waiting" };
  }

  const summary = { ...rest, nightsBeforeStr };

  return { kind: summary.failed.length === 0 ? "ok" : "failed", summary };
}

// Reads size as float8, because pg returns a bigint column as a string.
async function readImportedVersions(client: pg.ClientBase): Promise<ImportedFile[]> {
  const { rows } = await client.query<ImportedFile>(
    "select path, size::float8 as size, sha256, ctime from derived.files",
  );

  return rows;
}

/**
 * Imports what changed in the CPAP data folder into derived, one poll per call to `poll()`. Between
 * polls, it stores the `PollState`, the poll count, and the last poll's count of nights older than
 * the first used day in the saved STR.edf days. `IngestLoop` calls `poll()` and decides when to poll again.
 *
 * Each poll takes airway's advisory lock in try mode. When another session holds the lock, the poll
 * ends as `skipped`. When the poll takes the lock, it runs `importFolder` against derived. After
 * each `ok` poll, it records the poll's start time in the `airway.ingest.last_success` gauge.
 */
export class Poller {
  private readonly state: PollState = { seen: new Map(), percentilesDue: true };
  private readonly lastSuccess = new GaugeMetric({
    meter: "airway/ingest",
    name: "airway.ingest.last_success",
    description: "Unix time of the last successful poll.",
    unit: "s",
  });
  private polls = 0;
  /** Stores the last poll's count of nights older than the first used day in the saved STR.edf days. */
  private nightsBeforeStr: number | null = null;

  /**
   * Each poll creates a child of `logger` with the poll number, and both the poll and the importer
   * log through that child.
   */
  constructor(
    private readonly logger: Logger,
    private readonly clock: () => Temporal.Instant,
    private readonly write: pg.Pool,
    private readonly importer: Importer,
  ) {}

  /**
   * Runs one poll: takes the lock, imports into derived, and logs the outcome. When a night fails, it
   * sets the span's status to error. When a step throws, it logs the error, sets the span's status to
   * error, and returns `error`.
   */
  @Traced()
  async poll(): Promise<PollOutcome> {
    const span = getCurrentSpan();
    this.polls += 1;
    // The importer logs through pollLogger, so its log lines include the poll number too.
    const pollLogger = this.logger.child({ poll: this.polls });
    const log = pollLogger.child({ module: "Poller" });
    const now = this.clock();

    try {
      const outcome = toPollOutcome(
        await withAdvisoryLock(
          this.write,
          { kind: "try" },
          async (client) => await this.importChanges(client, now, pollLogger),
        ),
      );

      span.setAttribute(ATTR_AIRWAY_INGEST_POLL_OUTCOME, outcome.kind);

      if (outcome.kind === "failed") {
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.setAttribute(ATTR_ERROR_TYPE, "nights_failed");
      }

      this.report(log, now, outcome);

      return outcome;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttributes({
        [ATTR_AIRWAY_INGEST_POLL_OUTCOME]: "failed",
        [ATTR_ERROR_TYPE]: getErrorKind(error),
      });
      log.warn({ err: error }, "poll failed");

      return { kind: "error" };
    }
  }

  /**
   * Imports the files that changed since the last import. When derived is unusable, skips the
   * import and returns `version_mismatch` or `derived_empty`.
   */
  private async importChanges(
    client: pg.PoolClient,
    now: Temporal.Instant,
    pollLogger: Logger,
  ): Promise<ImportSummary | UnusableDerived> {
    const unusable = checkMeta(await readMeta(client));

    if (unusable !== null) {
      return unusable;
    }

    return await this.importer.importFolder(
      {
        schema: "derived",
        client,
        pool: this.write,
        imported: await readImportedVersions(client),
        state: this.state,
        now,
      },
      pollLogger,
    );
  }

  /**
   * Logs the poll's outcome. After an `ok` poll, sets the last-success gauge to `now`. Stores the
   * number of nights older than the first used day in the saved STR.edf days. The next poll
   * compares its own count with the stored number.
   */
  private report(
    log: Logger,
    now: Temporal.Instant,
    outcome: Exclude<PollOutcome, PollFailed>,
  ): void {
    if (outcome.kind === "skipped") {
      log.debug("poll skipped; lock held");

      return;
    }

    if (outcome.kind === "waiting") {
      log.debug("poll waiting for STR.edf");

      return;
    }

    if (outcome.kind === "version_mismatch") {
      log.warn(
        { stored: outcome.stored, expected: DERIVED_VERSION },
        "derived.meta stores another derived_version; skipping the import",
      );

      return;
    }

    if (outcome.kind === "derived_empty") {
      log.warn("derived.meta is missing or empty; skipping the import");

      return;
    }

    const { planned, committed, failed, nightsBeforeStr } = outcome.summary;

    if (outcome.kind === "failed") {
      log.warn(
        { planned, committed, failed: failed.map(String) },
        "poll finished with failed nights",
      );
    } else {
      this.lastSuccess.setInstant(now, {});

      if (planned === 0) {
        log.debug("poll idle");
      } else {
        log.info({ planned, committed }, "poll imported nights");
      }
    }

    // Warns only when the count changes, because it stays the same on every poll until STR.edf changes.
    if (nightsBeforeStr > 0 && nightsBeforeStr !== this.nightsBeforeStr) {
      log.warn(
        { nightsBeforeStr },
        "found nights older than the first used day in the saved STR.edf days",
      );
    }

    this.nightsBeforeStr = nightsBeforeStr;
  }
}
