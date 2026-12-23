// Runs the notes migrations at startup, under the advisory lock that polls and rebuilds take.
import type pg from "pg";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as applyMigrations } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SpanStatusCode } from "@opentelemetry/api";
import { ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED, ATTR_ERROR_TYPE } from "../attributes.ts";
import type { Logger } from "../logger.ts";
import { Loop, type Next } from "../loop.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";
import { withAdvisoryLock, type LockUnavailable } from "./lock.ts";
import type { Queryable } from "./query.ts";

// When the lock wait times out, the run returns lock_unavailable, and the migrator tries again.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

/** Defines how long the migrator waits before it retries a failed run. */
const MIGRATION_RETRY = Temporal.Duration.from({ minutes: 2 });

/**
 * Reports whether the image's migrations include every migration that the database has applied:
 *
 * - `ok`: every applied hash matches one of the image's migrations.
 * - `unknown`: a newer image applied the migrations in `hashes`, so this image is a rollback.
 */
type MigrationCheck = { kind: "ok" } | { kind: "unknown"; hashes: string[] };

/** Finds the applied migration hashes that are missing from the image's migrations. */
export function checkMigrations(
  applied: readonly string[],
  known: readonly string[],
): MigrationCheck {
  const hashes = applied.filter((hash) => !known.includes(hash));

  return hashes.length === 0 ? { kind: "ok" } : { kind: "unknown", hashes };
}

/** Lists the applied migrations that a newer image added. */
type UnknownMigration = { kind: "unknown_migration"; hashes: string[] };

/** Counts the migrations that a run applied. */
type Migrated = { kind: "migrated"; applied: number };

/**
 * Tracks the notes migrations:
 *
 * - `migrating`: a run is in flight.
 * - `done`: a run succeeded.
 * - `failed`: the migrator is waiting to retry.
 * - `unknown`: the database has a migration from a newer image.
 */
type MigrationStatus = { kind: "migrating" | "done" | "failed" | "unknown" };

/** A reason that /readyz reports until the notes migrations finish. */
export type MigrationNotReady = {
  kind: "notes_migrating" | "migration_failed" | "unknown_migration";
};

const NOT_READY = {
  migrating: "notes_migrating",
  failed: "migration_failed",
  unknown: "unknown_migration",
} as const satisfies Record<Exclude<MigrationStatus["kind"], "done">, MigrationNotReady["kind"]>;

/** Returns the reason that /readyz reports for `status`, or an empty list when the status is `done`. */
export const getMigrationReasons = ({ kind }: MigrationStatus): MigrationNotReady[] =>
  kind === "done" ? [] : [{ kind: NOT_READY[kind] }];

/**
 * Runs the notes migrations in `folder` in the background until a run succeeds. It retries a failed
 * run after `MIGRATION_RETRY`. After `unknown_migration`, it stops retrying, because a person has to
 * deploy the newer image again.
 */
export class NotesMigrator implements AsyncDisposable {
  private readonly log: Logger;
  private readonly loop = new Loop(
    async () => await this.run(),
    (error) => {
      this.current = { kind: "failed" };
      // The logger leaves the SQL out of a database error, because most statements include a row's
      // values. A migration's SQL comes from the image, so this handler logs it.
      const sql = error instanceof DrizzleQueryError ? error.query : undefined;
      this.log.warn({ err: error, sql }, "notes migrations failed; retrying in 2 minutes");

      return MIGRATION_RETRY;
    },
  );
  private current: MigrationStatus = { kind: "migrating" };

  /** `lockTimeout` sets how long a run waits for the advisory lock. Tests shorten it. */
  constructor(
    private readonly pool: pg.Pool,
    private readonly folder: string,
    logger: Logger,
    private readonly lockTimeout = LOCK_TIMEOUT,
  ) {
    this.log = logger.child({ module: "NotesMigrator" });
  }

  /** Schedules the first run for the next timer tick. */
  start(): void {
    this.loop.start();
  }

  /** Returns the reason that /readyz reports until a run succeeds. */
  getNotReadyReasons(): MigrationNotReady[] {
    return getMigrationReasons(this.current);
  }

  /**
   * Applies the migrations on the write pool. It waits up to `lockTimeout` for the advisory
   * lock. If the database has applied a migration that `folder` doesn't contain, it returns
   * `unknown_migration` before it applies any migration. Drizzle records each migration in
   * `drizzle.__drizzle_migrations`.
   *
   * Throws when it can't read `folder`, or when a statement fails.
   */
  @Traced()
  async migrate(): Promise<Migrated | UnknownMigration | LockUnavailable> {
    const span = getCurrentSpan();
    const known = readMigrationFiles({ migrationsFolder: this.folder });

    const outcome = await withAdvisoryLock(
      this.pool,
      { kind: "wait", timeout: this.lockTimeout },
      async (client): Promise<Migrated | UnknownMigration> => {
        const applied = await readAppliedHashes(client);
        const check = checkMigrations(
          applied,
          known.map(({ hash }) => hash),
        );

        if (check.kind === "unknown") {
          return { kind: "unknown_migration", hashes: check.hashes };
        }

        await applyMigrations(drizzle({ client }), { migrationsFolder: this.folder });

        return { kind: "migrated", applied: known.length - applied.length };
      },
    );

    if (outcome.kind === "migrated") {
      span.setAttribute(ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED, outcome.applied);
    } else {
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute(ATTR_ERROR_TYPE, outcome.kind);
    }

    return outcome;
  }

  /**
   * Runs `migrate` once, then logs the outcome and updates the status. Returns `"stop"` after a
   * success or `unknown_migration`, and the wait before the next run otherwise.
   */
  private async run(): Promise<Next> {
    this.current = { kind: "migrating" };

    const outcome = await this.migrate();

    if (outcome.kind === "migrated") {
      this.current = { kind: "done" };
      this.log.info({ applied: outcome.applied }, "notes migrated");

      return "stop";
    }

    if (outcome.kind === "unknown_migration") {
      this.current = { kind: "unknown" };
      this.log.error(
        { error: outcome },
        "the database has notes migrations from a newer image; deploy that image again",
      );

      return "stop";
    }

    this.current = { kind: "failed" };
    this.log.warn({ error: outcome }, "notes migrations failed; retrying in 2 minutes");

    return MIGRATION_RETRY;
  }

  /** Cancels the next retry and waits for the run in flight. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.loop[Symbol.asyncDispose]();
  }
}

// Returns an empty list when `drizzle.__drizzle_migrations` doesn't exist, as on a fresh database.
async function readAppliedHashes(client: Queryable): Promise<string[]> {
  const { rows } = await client.query<{ exists: boolean }>(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as exists",
  );

  if (rows[0]?.exists !== true) {
    return [];
  }

  const applied = await client.query<{ hash: string }>(
    "select hash from drizzle.__drizzle_migrations",
  );

  return applied.rows.map(({ hash }) => hash);
}
