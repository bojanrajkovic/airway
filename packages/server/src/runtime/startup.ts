// Runs the server's startup work in the background: the notes migrations and ingest. It also
// computes the /readyz response.
import { setTimeout as sleep } from "node:timers/promises";
import { context } from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";
import { ResultAsync } from "neverthrow";
import { migrateNotes } from "../db/migrate.ts";
import { RETRY, startIngest, type IngestStatus } from "../ingest/startup.ts";
import type { AppContext } from "./context.ts";

// Kubernetes probes /readyz every few seconds, so the check treats a database that takes longer
// than this to respond as unreachable.
const DATABASE_TIMEOUT_MS = 2_000;

/**
 * Tracks the notes migrations:
 *
 * - `migrating`: a run is in flight.
 * - `done`: a run succeeded.
 * - `failed`: startup is waiting to retry.
 * - `unknown`: the database has a migration from a newer image.
 */
export type MigrationStatus = { kind: "migrating" | "done" | "failed" | "unknown" };

/** Describes one check that hasn't passed. `derived_blocked` includes the startup loop's reason. */
export type NotReady =
  | {
      kind:
        | "database_unreachable"
        | "night_pool_not_ready"
        | "notes_migrating"
        | "unknown_migration"
        | "migration_failed"
        | "derived_rebuilding";
    }
  | {
      kind: "derived_blocked";
      reason: Extract<IngestStatus, { kind: "blocked" }>["reason"];
    };

/** Resolves to the body of the /readyz response. */
export type Readiness = { status: "ready" } | { status: "not_ready"; reasons: NotReady[] };

/** Lists the state that readiness depends on. */
export type ReadinessInputs = {
  database: boolean;
  nightPoolReady: boolean;
  migrations: MigrationStatus;
  ingest: { queryable: boolean; status: IngestStatus };
};

const MIGRATION_REASONS = {
  migrating: { kind: "notes_migrating" },
  failed: { kind: "migration_failed" },
  unknown: { kind: "unknown_migration" },
} as const satisfies Record<Exclude<MigrationStatus["kind"], "done">, NotReady>;

/** Returns every check that hasn't passed yet. An empty list means the server is ready. */
export function readinessReasons({
  database,
  nightPoolReady,
  migrations,
  ingest,
}: ReadinessInputs): NotReady[] {
  const reasons: NotReady[] = [];

  if (!database) {
    reasons.push({ kind: "database_unreachable" });
  }

  if (!nightPoolReady) {
    reasons.push({ kind: "night_pool_not_ready" });
  }

  if (migrations.kind !== "done") {
    reasons.push(MIGRATION_REASONS[migrations.kind]);
  }

  if (!ingest.queryable) {
    reasons.push(
      ingest.status.kind === "blocked"
        ? { kind: "derived_blocked", reason: ingest.status.reason }
        : { kind: "derived_rebuilding" },
    );
  }

  return reasons;
}

/** Exposes readiness to /readyz. Disposing it stops the migration retries and ingest. */
export type Startup = AsyncDisposable & { readiness: () => Promise<Readiness> };

/**
 * Runs the notes migrations from `migrationsFolder` and starts ingest at the same time, because
 * derived doesn't depend on notes. Both acquire the advisory lock, so only one of them runs its
 * locked steps at a time. It retries a failed migration run after `RETRY`. After
 * `unknown_migration`, it stops retrying, because a person has to deploy the newer image again.
 * `lockTimeout` sets how long the migrations and ingest wait for the advisory lock. Tests shorten
 * it.
 */
export function startServer(
  ctx: AppContext,
  { migrationsFolder, ...locking }: { migrationsFolder: string; lockTimeout?: Temporal.Duration },
): Startup {
  const logger = ctx.logger.child({ module: "runtime.startup" });

  let migrations: MigrationStatus = { kind: "migrating" };
  let stopped = false;
  let timer: NodeJS.Timeout | undefined = undefined;
  let running: Promise<void> = Promise.resolve();

  const retry = (): void => {
    migrations = { kind: "failed" };

    if (!stopped) {
      timer = setTimeout(migrate, RETRY.total("milliseconds"));
    }
  };

  function migrate(): void {
    migrations = { kind: "migrating" };
    running = migrateNotes(ctx, { folder: migrationsFolder, ...locking })
      .match(
        ({ applied }) => {
          migrations = { kind: "done" };
          logger.info({ applied }, "notes migrated");
        },
        (error) => {
          if (error.kind === "unknown_migration") {
            migrations = { kind: "unknown" };
            logger.error(
              { error },
              "the database has notes migrations from a newer image; deploy that image again",
            );

            return;
          }

          logger.warn({ error }, "notes migrations failed; retrying in 2 minutes");
          retry();
        },
      )
      .catch((error: unknown) => {
        logger.error({ err: error }, "notes migrations threw; retrying in 2 minutes");
        retry();
      });
  }

  migrate();
  const ingest = startIngest(ctx, locking);

  return {
    async readiness() {
      const database = await ResultAsync.fromPromise(
        Promise.race([
          // The HTTP instrumentation skips probe requests, so without suppression this query would start
          // a root span on every probe.
          context.with(
            suppressTracing(context.active()),
            async () => await ctx.db.api.query("select 1"),
          ),
          sleep(DATABASE_TIMEOUT_MS, undefined, { ref: false }).then(() => {
            throw new Error("the database didn't answer in time");
          }),
        ]),
        () => undefined,
      ).match(
        () => true,
        () => false,
      );
      const reasons = readinessReasons({
        database,
        nightPoolReady: ctx.nightPool.ready,
        migrations,
        ingest: { queryable: ingest.queryable(), status: ingest.status() },
      });

      return reasons.length === 0 ? { status: "ready" } : { status: "not_ready", reasons };
    },
    async [Symbol.asyncDispose]() {
      stopped = true;
      clearTimeout(timer);
      await running;
      await ingest[Symbol.asyncDispose]();
    },
  };
}
