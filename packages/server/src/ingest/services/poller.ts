// Polls the CPAP data folder and imports what changed into derived.
import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { err, ok, type ResultAsync, type Result } from "neverthrow";
import type pg from "pg";
import { ATTR_AIRWAY_INGEST_POLL_OUTCOME } from "../../attributes.ts";
import { withAdvisoryLock, type LockFailure } from "../../db/lock.ts";
import { query, type QueryError } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import { GaugeMetric } from "../../metrics.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import type { Importer, ImportError, ImportSummary } from "./import.ts";
import { readMeta, type StoredMeta } from "../tables/meta.ts";
import { ImportMetrics } from "../metrics.ts";
import type { SeenFile } from "../files/readiness.ts";
import type { ImportedFile } from "../files/versions.ts";

/** Defines the wait between the end of one poll and the start of the next. */
export const POLL_INTERVAL = Temporal.Duration.from({ minutes: 5 });
/** Defines the wait before the next poll after a poll that ended as `skipped`. */
export const LOCK_RETRY_INTERVAL = Temporal.Duration.from({ seconds: 10 });

type UnusableDerived = { kind: "version_mismatch"; stored: number } | { kind: "derived_empty" };
type PollError = ImportError | QueryError | LockFailure | UnusableDerived;
type StepError = Exclude<PollError, { kind: "lock_unavailable" } | UnusableDerived>;

/**
 * Decides whether a poll can import into derived. Returns `version_mismatch` when derived.meta
 * stores another `DERIVED_VERSION`, as it does after a newer pod's rebuild during a rolling update.
 * Returns `derived_empty` when derived.meta is missing or has no row.
 */
export function checkMeta(meta: StoredMeta): Result<void, UnusableDerived> {
  if (meta.kind !== "present") {
    return err({ kind: "derived_empty" });
  }

  return meta.version === DERIVED_VERSION
    ? ok(undefined)
    : err({ kind: "version_mismatch", stored: meta.version });
}

/** Resolves to the summary of an import pass that read STR.edf. */
type StrSummary = ImportSummary & { nightsBeforeStr: number };

/**
 * Says how a poll ended:
 *
 * - `ok`: `importFolder` committed every planned night.
 * - `failed`: `importFolder` finished and listed at least one night in `summary.failed`.
 * - `waiting`: STR.edf wasn't ready, so the planner deferred every night.
 * - `skipped`: another session held the advisory lock.
 * - `version_mismatch`: derived.meta stored another `DERIVED_VERSION`, so the poll skipped the import.
 * - `derived_empty`: derived.meta was missing or had no row, so the poll skipped the import.
 */
export type PollOutcome =
  | { kind: "ok"; summary: StrSummary }
  | { kind: "failed"; summary: StrSummary }
  | { kind: "waiting" }
  | { kind: "skipped" }
  | UnusableDerived;

/**
 * Turns a poll's result into its outcome. Converts `lock_unavailable` to `skipped`, returns
 * `version_mismatch` and `derived_empty` as outcomes, and passes every other error through.
 */
export function pollOutcome(
  result: ResultAsync<ImportSummary, PollError>,
): ResultAsync<PollOutcome, StepError> {
  return result
    .map(({ nightsBeforeStr, ...rest }): PollOutcome => {
      if (nightsBeforeStr === null) {
        return { kind: "waiting" };
      }

      const summary = { ...rest, nightsBeforeStr };

      return { kind: summary.failed.length === 0 ? "ok" : "failed", summary };
    })
    .orElse((error): Result<PollOutcome, StepError> => {
      if (error.kind === "lock_unavailable") {
        return ok({ kind: "skipped" });
      }

      return error.kind === "version_mismatch" || error.kind === "derived_empty"
        ? ok(error)
        : err(error);
    });
}

// Reads size as float8, because pg returns a bigint column as a string.
const importedVersions = (client: pg.ClientBase): ResultAsync<ImportedFile[], QueryError> =>
  query<ImportedFile>(
    client,
    "select path, size::float8 as size, sha256, ctime from derived.files",
  ).map(({ rows }) => rows);

/**
 * Imports what changed in the CPAP data folder into derived, one poll per call to `poll()`. It
 * stores the files it has seen, the poll count, and the last poll's count of nights older than
 * STR.edf's first used day between polls. After a `derived_empty` poll, it clears the files it has
 * seen, because the rebuild that follows writes `files` rows only for the nights it imports.
 * `IngestLoop` calls `poll()` and decides when to poll again.
 *
 * Each poll takes airway's advisory lock in try mode. When another session holds the lock, the poll
 * ends as `skipped`. When the poll takes the lock, it runs `importFolder` against derived. After
 * each `ok` poll, it records the poll's start time in the `airway.ingest.last_success` gauge.
 */
export class Poller {
  private readonly seen = new Map<string, SeenFile>();
  private readonly metrics = new ImportMetrics();
  private readonly lastSuccess = new GaugeMetric({
    meter: "airway/ingest",
    name: "airway.ingest.last_success",
    description: "Unix time of the last successful poll.",
    unit: "s",
  });
  private polls = 0;
  /** Stores the last poll's count of nights older than STR.edf's first used day. */
  private nightsBeforeStr: number | null = null;

  /**
   * Each poll creates a child of `logger` with the poll number, and both the poll and the importer
   * log through that child.
   */
  constructor(
    private readonly logger: Logger,
    private readonly clock: () => Temporal.Instant,
    private readonly write: pg.Pool,
    private readonly importer: Pick<Importer, "importFolder">,
  ) {}

  /** Runs one poll: takes the lock, imports into derived, and logs the outcome. */
  @Traced()
  poll(): ResultAsync<PollOutcome, StepError> {
    const span = currentSpan();
    this.polls += 1;
    // The importer logs through pollLogger, so its log lines include the poll number too.
    const pollLogger = this.logger.child({ poll: this.polls });
    const log = pollLogger.child({ module: "Poller" });
    const now = this.clock();

    return pollOutcome(
      withAdvisoryLock(this.write, { kind: "try" }, (client) =>
        readMeta(client)
          .andThen(checkMeta)
          .andThen(() => importedVersions(client))
          .andThen((imported) =>
            this.importer.importFolder(
              { client, pool: this.write, schema: "derived" },
              { imported, seen: this.seen, since: () => now },
              this.metrics,
              pollLogger,
            ),
          ),
      ),
    )
      .andTee(({ kind }) => {
        span.setAttribute(ATTR_AIRWAY_INGEST_POLL_OUTCOME, kind);
      })
      .orTee(() => {
        span.setAttribute(ATTR_AIRWAY_INGEST_POLL_OUTCOME, "failed");
      })
      .map((outcome) => {
        this.report(log, now, outcome);

        return outcome;
      })
      .mapErr((error) => {
        log.warn({ error }, "poll failed");

        return error;
      });
  }

  private report(log: Logger, now: Temporal.Instant, outcome: PollOutcome): void {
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
      // Ingest rebuilds next. A night that fails in that rebuild has no `files` rows. If the
      // night's files stayed in `seen`, later polls would treat them as unchanged and never import
      // the night.
      this.seen.clear();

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
      log.warn({ nightsBeforeStr }, "found nights older than STR.edf's first used day");
    }

    this.nightsBeforeStr = nightsBeforeStr;
  }
}
