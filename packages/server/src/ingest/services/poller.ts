// Polls the CPAP data folder every 5 minutes and imports what changed into derived.
import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { err, ok, ResultAsync, type Result } from "neverthrow";
import type pg from "pg";
import { ATTR_AIRWAY_INGEST_POLL_OUTCOME } from "../../attributes.ts";
import { withAdvisoryLock, type LockFailure } from "../../db/lock.ts";
import { query, type QueryError } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import { GaugeMetric } from "../../metrics.ts";
import type { AppContext } from "../../runtime/context.ts";
import { inSpanAsync } from "../../telemetry.ts";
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

/** Stores the state that the poller reuses across polls. */
type PollerState = {
  ctx: AppContext;
  importer: Pick<Importer, "importFolder">;
  seen: Map<string, SeenFile>;
  metrics: ImportMetrics;
  lastSuccess: GaugeMetric;
  polls: number;
  /** Stores the last poll's count of nights older than STR.edf's first used day. */
  nightsBeforeStr: number | null;
};

// Reads size as float8, because pg returns a bigint column as a string.
const importedVersions = (client: pg.ClientBase): ResultAsync<ImportedFile[], QueryError> =>
  query<ImportedFile>(
    client,
    "select path, size::float8 as size, sha256, ctime from derived.files",
  ).map(({ rows }) => rows);

function report(
  state: PollerState,
  logger: Logger,
  now: Temporal.Instant,
  outcome: PollOutcome,
): void {
  if (outcome.kind === "skipped") {
    logger.debug("poll skipped; lock held");

    return;
  }

  if (outcome.kind === "waiting") {
    logger.debug("poll waiting for STR.edf");

    return;
  }

  if (outcome.kind === "version_mismatch") {
    logger.warn(
      { stored: outcome.stored, expected: DERIVED_VERSION },
      "derived.meta stores another derived_version; skipping the import",
    );

    return;
  }

  if (outcome.kind === "derived_empty") {
    logger.warn("derived.meta is missing or empty; skipping the import");

    return;
  }

  const { planned, committed, failed, nightsBeforeStr } = outcome.summary;

  if (outcome.kind === "failed") {
    logger.warn(
      { planned, committed, failed: failed.map(String) },
      "poll finished with failed nights",
    );
  } else {
    state.lastSuccess.setInstant(now, {});

    if (planned === 0) {
      logger.debug("poll idle");
    } else {
      logger.info({ planned, committed }, "poll imported nights");
    }
  }

  // Warns only when the count changes, because it stays the same on every poll until STR.edf changes.
  if (nightsBeforeStr > 0 && nightsBeforeStr !== state.nightsBeforeStr) {
    logger.warn({ nightsBeforeStr }, "found nights older than STR.edf's first used day");
  }

  state.nightsBeforeStr = nightsBeforeStr;
}

/**
 * Runs one poll: takes the lock, imports into derived, and records the outcome. Resolves to the
 * outcome's kind, or to `failed` when a step returned an error.
 */
async function poll(state: PollerState): Promise<PollOutcome["kind"]> {
  const { ctx } = state;
  state.polls += 1;
  // importFolder logs through pollLogger, so its log lines include the poll number too.
  const pollLogger = ctx.logger.child({ poll: state.polls });
  const logger = pollLogger.child({ module: "ingest.poller" });
  const now = ctx.clock();
  const { pool } = ctx.db.write;

  return await inSpanAsync("ingest.poll", (span) =>
    pollOutcome(
      withAdvisoryLock(pool, { kind: "try" }, (client) =>
        readMeta(client)
          .andThen(checkMeta)
          .andThen(() => importedVersions(client))
          .andThen((imported) =>
            state.importer.importFolder(
              { client, pool, schema: "derived" },
              { imported, seen: state.seen, since: () => now },
              state.metrics,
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
      }),
  ).match(
    (outcome) => {
      report(state, logger, now, outcome);

      return outcome.kind;
    },
    (error) => {
      logger.warn({ error }, "poll failed");

      return "failed" as const;
    },
  );
}

/**
 * Polls the CPAP data folder immediately, then again after each poll ends, so polls never overlap.
 * The wait is `POLL_INTERVAL`, or `LOCK_RETRY_INTERVAL` after a skipped poll. Disposing the result cancels the next poll and waits for the poll in flight.
 *
 * Each poll takes airway's advisory lock in try mode. When another session holds the lock, the poll
 * ends as `skipped`, and the poller polls again after `LOCK_RETRY_INTERVAL`. The retry is short
 * because the startup notes migration holds the lock for a few milliseconds while the first poll
 * runs. When the poll takes the lock, it runs `importFolder` against derived. After each `ok` poll,
 * it records the poll's start time in the `airway.ingest.last_success` gauge.
 *
 * When a poll ends as `derived_empty`, the poller stops and calls `onDerivedEmpty`, so the caller
 * can rebuild derived.
 */
export function startPoller(
  ctx: AppContext,
  importer: Pick<Importer, "importFolder">,
  { onDerivedEmpty }: { onDerivedEmpty: () => void },
): AsyncDisposable {
  const lastSuccess = new GaugeMetric({
    meter: "airway/ingest",
    name: "airway.ingest.last_success",
    description: "Unix time of the last successful poll.",
    unit: "s",
  });
  const state: PollerState = {
    ctx,
    importer,
    seen: new Map(),
    metrics: new ImportMetrics(),
    lastSuccess,
    polls: 0,
    nightsBeforeStr: null,
  };
  const logger = ctx.logger.child({ module: "ingest.poller" });

  let stopped = false;
  let timer: NodeJS.Timeout | undefined = undefined;
  let running: Promise<void> = Promise.resolve();

  const schedule = (delay: number): void => {
    timer = setTimeout(() => {
      running = poll(state)
        .catch((error: unknown) => {
          logger.error({ err: error }, "poll threw");

          return "failed" as const;
        })
        .then((kind) => {
          if (kind === "derived_empty") {
            stopped = true;
            onDerivedEmpty();
          } else if (!stopped) {
            const delay = kind === "skipped" ? LOCK_RETRY_INTERVAL : POLL_INTERVAL;

            schedule(delay.total("milliseconds"));
          }
        });
    }, delay);
  };

  schedule(0);

  return {
    async [Symbol.asyncDispose]() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
