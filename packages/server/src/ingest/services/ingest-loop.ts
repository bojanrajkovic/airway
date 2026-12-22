// Runs ingest's loop: decides at startup whether derived needs a rebuild, rebuilds it if so, and
// then polls.
import { DERIVED_VERSION } from "@airway/derived/ddl";
import { okAsync, ResultAsync } from "neverthrow";
import type pg from "pg";
import {
  ATTR_AIRWAY_INGEST_STARTUP_DECISION,
  ATTR_AIRWAY_INGEST_STARTUP_REASON,
} from "../../attributes.ts";
import { thrown, type Queryable, type ThrownError } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";
import { Loop, type Next } from "../../loop.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import { DERIVED_SCHEMA_HASH, readMeta, type StoredMeta } from "../tables/meta.ts";
import { LOCK_RETRY_INTERVAL, POLL_INTERVAL, type Poller, type PollOutcome } from "./poller.ts";
import type { Rebuilder, RebuildError } from "./rebuild.ts";

/** Defines the wait before the loop decides again after a failed startup pass. */
export const RETRY = Temporal.Duration.from({ minutes: 2 });

// When the lock wait times out, the pass fails with lock_unavailable, and the loop tries again
// after RETRY.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

/**
 * Says whether derived needs a rebuild at startup:
 *
 * - `none`: derived.meta stores the image's `DERIVED_VERSION`.
 * - `rebuild`: derived is `missing`, `empty`, or built by another version (`version_differs`).
 *   `serveOld` is true when the old tables have the image's schema, so queries can read them
 *   during the rebuild.
 */
export type StartupDecision =
  | { kind: "none" }
  | {
      kind: "rebuild";
      reason: "missing" | "empty" | "version_differs";
      serveOld: boolean;
    };

/** Decides whether derived needs a rebuild, given derived.meta and the image's schema hash. */
export function decideStartupRebuild(meta: StoredMeta, schemaHash: string): StartupDecision {
  if (meta.kind !== "present") {
    return { kind: "rebuild", reason: meta.kind, serveOld: false };
  }

  if (meta.version === DERIVED_VERSION) {
    return { kind: "none" };
  }

  return { kind: "rebuild", reason: "version_differs", serveOld: meta.schemaHash === schemaHash };
}

/** The reason that /readyz reports when queries can't read derived on the server that runs them. */
export type DerivedNotReady = { kind: "derived_unreadable" };

/**
 * Reads derived.meta on `server`. Returns `derived_unreadable` when derived is missing or empty
 * there, when its tables have another image's schema, or when the read fails.
 */
export async function derivedReasons(server: Queryable): Promise<DerivedNotReady[]> {
  try {
    const decision = decideStartupRebuild(await readMeta(server), DERIVED_SCHEMA_HASH);

    return decision.kind === "none" || decision.serveOld ? [] : [{ kind: "derived_unreadable" }];
  } catch {
    return [{ kind: "derived_unreadable" }];
  }
}

type StartupError = RebuildError | ThrownError;

/**
 * Reports what ingest is doing:
 *
 * - `rebuilding`: the loop is deciding or rebuilding.
 * - `ready`: derived is current and the loop is polling.
 * - `blocked`: the last pass failed with `reason`, and the loop tries again after `RETRY`.
 *   `reason` is the error's `errorKind`, or `pass_threw` when the pass threw an error instead of
 *   returning one.
 */
export type IngestStatus =
  | { kind: "rebuilding" }
  | { kind: "ready" }
  | { kind: "blocked"; reason: string };

/** A reason that /readyz reports while queries can't read derived. */
export type IngestNotReady =
  | { kind: "derived_rebuilding" }
  | { kind: "derived_blocked"; reason: string };

/**
 * Returns the reason that /readyz reports for the ingest loop, or an empty list when `queryable` is
 * true. The server is ready while queries read the old tables, even if the loop is blocked.
 */
export function ingestReasons(queryable: boolean, status: IngestStatus): IngestNotReady[] {
  if (queryable) {
    return [];
  }

  return [
    status.kind === "blocked"
      ? { kind: "derived_blocked", reason: status.reason }
      : { kind: "derived_rebuilding" },
  ];
}

/** Names what the ingest loop does on its next pass: decide and rebuild, or poll. */
type Phase = "starting" | "polling";

const NO_WAIT = Temporal.Duration.from({ seconds: 0 });

/** The phase of the loop's next pass, and the wait before it. */
type AfterPoll = { phase: Phase; wait: Temporal.Duration };

/**
 * Returns the loop's next phase and the wait before it, given the kind of the poll that just ended:
 *
 * - `derived_empty`: `starting` with no wait, so ingest rebuilds derived.
 * - `skipped`: `polling` after `LOCK_RETRY_INTERVAL`.
 * - any other kind: `polling` after `POLL_INTERVAL`.
 */
export function afterPoll(kind: PollOutcome["kind"]): AfterPoll {
  if (kind === "derived_empty") {
    return { phase: "starting", wait: NO_WAIT };
  }

  if (kind === "skipped") {
    return { phase: "polling", wait: LOCK_RETRY_INTERVAL };
  }

  return { phase: "polling", wait: POLL_INTERVAL };
}

/**
 * Runs ingest's loop in two phases, and exposes its state to the readiness check.
 *
 * - `starting`: reads derived.meta and decides whether to rebuild. On `none`, it moves to
 *   `polling`. On `rebuild`, it rebuilds on the write pool, with `allowDroppedNights` false, and
 *   then moves to `polling`. A failed pass waits `RETRY` and decides again, so the loop picks up
 *   tables that another process swaps in, such as `airway rebuild --allow-dropped-nights`.
 * - `polling`: runs one poll, then waits for the duration that `afterPoll` returns. After a poll
 *   that finds derived empty, the loop moves to `starting`.
 *
 * The loop is in `polling` while `status()` returns `ready`, and in `starting` otherwise.
 *
 * `lockTimeout` sets how long a rebuild waits for the advisory lock. Tests shorten it.
 */
export class IngestLoop implements AsyncDisposable {
  private readonly log: Logger;
  private readonly loop = new Loop(
    async () => await this.pass(),
    (error) => this.threw(error),
  );
  private current: IngestStatus = { kind: "rebuilding" };
  private serving = false;

  constructor(
    logger: Logger,
    private readonly write: pg.Pool,
    private readonly rebuilder: Pick<Rebuilder, "run">,
    private readonly poller: Pick<Poller, "poll">,
    private readonly lockTimeout = LOCK_TIMEOUT,
  ) {
    this.log = logger.child({ module: "IngestLoop" });
  }

  /** Schedules the first pass for the next timer tick. */
  start(): void {
    this.loop.start();
  }

  /** Returns true when queries can read derived. */
  queryable(): boolean {
    return this.serving;
  }

  status(): IngestStatus {
    return this.current;
  }

  /** Returns `derived_rebuilding` or `derived_blocked` while queries can't read derived. */
  notReady(): IngestNotReady[] {
    return ingestReasons(this.serving, this.current);
  }

  /** Reads derived.meta, decides whether to rebuild, and rebuilds if so. */
  @Traced()
  startUp(): ResultAsync<void, StartupError> {
    const span = currentSpan();

    return ResultAsync.fromPromise(readMeta(this.write), thrown)
      .map((meta) => decideStartupRebuild(meta, DERIVED_SCHEMA_HASH))
      .andThen((decision) => {
        span.setAttribute(ATTR_AIRWAY_INGEST_STARTUP_DECISION, decision.kind);
        this.log.info({ decision }, "startup decision");

        if (decision.kind === "none") {
          return okAsync(undefined);
        }

        span.setAttribute(ATTR_AIRWAY_INGEST_STARTUP_REASON, decision.reason);
        this.current = { kind: "rebuilding" };
        this.serving = decision.serveOld;

        return this.rebuilder
          .run({ allowDroppedNights: false, lockTimeout: this.lockTimeout })
          .map(() => undefined);
      });
  }

  private async pass(): Promise<Next> {
    if (this.current.kind === "ready") {
      const kind = await this.poller.poll().match(
        ({ kind }) => kind,
        () => "failed" as const,
      );
      const { phase, wait } = afterPoll(kind);

      if (phase === "starting") {
        this.current = { kind: "rebuilding" };
        this.serving = false;
      }

      return wait;
    }

    return await this.startUp().match(
      (): Next => {
        this.current = { kind: "ready" };
        this.serving = true;

        return NO_WAIT;
      },
      (error): Next => {
        this.log.warn(
          "cause" in error ? { err: error.cause } : { error },
          "startup pass failed; deciding again after the retry wait",
        );
        this.current = { kind: "blocked", reason: error.kind };

        return RETRY;
      },
    );
  }

  private threw(error: unknown): Next {
    if (this.current.kind === "ready") {
      this.log.error({ err: error }, "poll threw");

      return afterPoll("failed").wait;
    }

    this.log.error({ err: error }, "startup pass threw; deciding again after the retry wait");
    this.current = { kind: "blocked", reason: "pass_threw" };

    return RETRY;
  }

  /** Cancels the next pass and waits for the pass in flight. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.loop[Symbol.asyncDispose]();
  }
}
