// Decides at startup whether derived needs a rebuild, rebuilds it if so, and then starts the poller.
import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { okAsync, type ResultAsync } from "neverthrow";
import {
  ATTR_AIRWAY_INGEST_STARTUP_DECISION,
  ATTR_AIRWAY_INGEST_STARTUP_REASON,
} from "../../attributes.ts";
import type { QueryError } from "../../db/query.ts";
import type { AppContext } from "../../runtime/context.ts";
import { inSpanAsync } from "../../telemetry.ts";
import { DERIVED_SCHEMA_HASH, readMeta, type StoredMeta } from "../tables/meta.ts";
import type { Importer } from "./import.ts";
import { startPoller } from "./poller.ts";
import type { Rebuilder, RebuildError } from "./rebuild.ts";

/** Defines the wait before the startup loop decides again after a failed pass. */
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

type StartupError = RebuildError | QueryError;

/**
 * Reports what ingest is doing:
 *
 * - `rebuilding`: the loop is deciding or rebuilding.
 * - `ready`: derived is current and the poller is running.
 * - `blocked`: the last pass failed with `reason`, and the loop tries again after `RETRY`.
 *   `reason` is `pass_threw` when the pass threw.
 */
export type IngestStatus =
  | { kind: "rebuilding" }
  | { kind: "ready" }
  | { kind: "blocked"; reason: StartupError["kind"] | "pass_threw" };

/** Exposes ingest's state to the readiness check. Disposing it stops the loop and the poller. */
export type Ingest = AsyncDisposable & {
  /** Returns true when queries can read derived. */
  queryable: () => boolean;
  status: () => IngestStatus;
};

/**
 * Runs the startup loop. Each pass reads derived.meta and decides whether to rebuild. On `none`,
 * it starts the poller. On `rebuild`, it rebuilds on the write pool, with `allowDroppedNights`
 * false, and then starts the poller. A failed pass waits `RETRY` and decides again, so the loop
 * picks up tables that another process swaps in, such as `airway rebuild --allow-dropped-nights`.
 * When the poller finds derived empty, the loop runs again.
 */
export function startIngest(
  ctx: AppContext,
  {
    importer,
    rebuilder,
  }: { importer: Pick<Importer, "importFolder">; rebuilder: Pick<Rebuilder, "run"> },
  { lockTimeout = LOCK_TIMEOUT }: { lockTimeout?: Temporal.Duration } = {},
): Ingest {
  const logger = ctx.logger.child({ module: "ingest.startup" });
  const { pool } = ctx.db.write;

  let status: IngestStatus = { kind: "rebuilding" };
  let queryable = false;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined = undefined;
  let running: Promise<void> = Promise.resolve();
  let poller: AsyncDisposable | undefined = undefined;

  const pass = (): ResultAsync<void, StartupError> =>
    inSpanAsync("ingest.startup", (span) =>
      readMeta(pool)
        .map((meta) => decideStartupRebuild(meta, DERIVED_SCHEMA_HASH))
        .andThen((decision) => {
          span.setAttribute(ATTR_AIRWAY_INGEST_STARTUP_DECISION, decision.kind);
          logger.info({ decision }, "startup decision");

          if (decision.kind === "none") {
            return okAsync(undefined);
          }

          span.setAttribute(ATTR_AIRWAY_INGEST_STARTUP_REASON, decision.reason);
          status = { kind: "rebuilding" };
          queryable = decision.serveOld;

          return rebuilder.run({ allowDroppedNights: false, lockTimeout }).map(() => undefined);
        }),
    );

  const retry = (reason: StartupError["kind"] | "pass_threw"): void => {
    status = { kind: "blocked", reason };

    if (!stopped) {
      timer = setTimeout(run, RETRY.total("milliseconds"));
    }
  };

  function run(): void {
    running = pass()
      .match(
        () => {
          status = { kind: "ready" };
          queryable = true;

          if (!stopped) {
            poller = startPoller(ctx, importer, { onDerivedEmpty });
          }
        },
        (error) => {
          logger.warn({ error }, "startup pass failed; deciding again after the retry wait");
          retry(error.kind);
        },
      )
      .catch((error: unknown) => {
        logger.error({ err: error }, "startup pass threw; deciding again after the retry wait");
        retry("pass_threw");
      });
  }

  // The poller has already stopped itself, so this callback drops the reference to it and runs the
  // loop again.
  function onDerivedEmpty(): void {
    poller = undefined;
    status = { kind: "rebuilding" };
    queryable = false;

    if (!stopped) {
      run();
    }
  }

  timer = setTimeout(run, 0);

  return {
    queryable: () => queryable,
    status: () => status,
    async [Symbol.asyncDispose]() {
      stopped = true;
      clearTimeout(timer);
      await running;
      await poller?.[Symbol.asyncDispose]();
    },
  };
}
