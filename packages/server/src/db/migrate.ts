// Runs the notes migrations at startup, under the advisory lock that polls and rebuilds take.
import type pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate as applyMigrations } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
import { errAsync, okAsync, ResultAsync, Result } from "neverthrow";
import { ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED } from "../attributes.ts";
import type { Logger } from "../logger.ts";
import { Loop, type Next } from "../loop.ts";
import { currentSpan, Traced } from "../telemetry.ts";
import { withAdvisoryLock, type LockFailure } from "./lock.ts";
import { query, type Queryable, type QueryError } from "./query.ts";

// When the lock wait times out, the migration fails with lock_unavailable, and the migrator tries again.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

/** Defines how long the migrator waits before it retries a failed run. */
export const MIGRATION_RETRY = Temporal.Duration.from({ minutes: 2 });

/**
 * Reports whether the image's migrations include every migration that the database has applied:
 *
 * - `ok`: every applied hash matches one of the image's migrations.
 * - `unknown`: a newer image applied the migrations in `hashes`, so this image is a rollback.
 */
export type MigrationCheck = { kind: "ok" } | { kind: "unknown"; hashes: string[] };

/** Finds the applied migration hashes that are missing from the image's migrations. */
export function checkMigrations(
  applied: readonly string[],
  known: readonly string[],
): MigrationCheck {
  const hashes = applied.filter((hash) => !known.includes(hash));

  return hashes.length === 0 ? { kind: "ok" } : { kind: "unknown", hashes };
}

/**
 * Reports why `NotesMigrator.migrate` stopped. `migrate` returns `migration_failed` when the
 * migrations folder is missing or unreadable, or when Postgres rejects a migration.
 */
export type MigrateError =
  | { kind: "unknown_migration"; hashes: string[] }
  | { kind: "migration_failed"; cause: unknown }
  | LockFailure
  | QueryError;

/** Resolves to the number of migrations that the run applied. */
export type Migrated = { applied: number };

const migrationFailed = (cause: unknown): MigrateError => ({ kind: "migration_failed", cause });

const readFolder = Result.fromThrowable(
  (folder: string): MigrationMeta[] => readMigrationFiles({ migrationsFolder: folder }),
  migrationFailed,
);

/**
 * Tracks the notes migrations:
 *
 * - `migrating`: a run is in flight.
 * - `done`: a run succeeded.
 * - `failed`: the migrator is waiting to retry.
 * - `unknown`: the database has a migration from a newer image.
 */
export type MigrationStatus = { kind: "migrating" | "done" | "failed" | "unknown" };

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
export const migrationReasons = ({ kind }: MigrationStatus): MigrationNotReady[] =>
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
      this.log.error({ err: error }, "notes migrations threw; retrying in 2 minutes");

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
  notReady(): MigrationNotReady[] {
    return migrationReasons(this.current);
  }

  /**
   * Applies the migrations on the write pool. It waits up to `lockTimeout` for the advisory
   * lock. If the database has applied a migration that `folder` doesn't contain, it returns
   * `unknown_migration` before it applies any migration. Drizzle records each migration in
   * `drizzle.__drizzle_migrations`.
   */
  @Traced()
  migrate(): ResultAsync<Migrated, MigrateError> {
    const span = currentSpan();

    return readFolder(this.folder)
      .asyncAndThen((known) =>
        withAdvisoryLock(
          this.pool,
          { kind: "wait", timeout: this.lockTimeout },
          (client): ResultAsync<Migrated, MigrateError> =>
            appliedHashes(client)
              .andThen((applied) => {
                const check = checkMigrations(
                  applied,
                  known.map(({ hash }) => hash),
                );

                return check.kind === "ok"
                  ? okAsync(applied.length)
                  : errAsync({ kind: "unknown_migration" as const, hashes: check.hashes });
              })
              .andThen((before) =>
                ResultAsync.fromPromise(
                  applyMigrations(drizzle({ client }), { migrationsFolder: this.folder }),
                  migrationFailed,
                ).map(() => ({ applied: known.length - before })),
              ),
        ),
      )
      .map((migrated) => {
        span.setAttribute(ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED, migrated.applied);

        return migrated;
      });
  }

  private async run(): Promise<Next> {
    this.current = { kind: "migrating" };

    return await this.migrate().match(
      ({ applied }): Next => {
        this.current = { kind: "done" };
        this.log.info({ applied }, "notes migrated");

        return "stop";
      },
      (error): Next => {
        if (error.kind === "unknown_migration") {
          this.current = { kind: "unknown" };
          this.log.error(
            { error },
            "the database has notes migrations from a newer image; deploy that image again",
          );

          return "stop";
        }

        this.current = { kind: "failed" };
        this.log.warn({ error }, "notes migrations failed; retrying in 2 minutes");

        return MIGRATION_RETRY;
      },
    );
  }

  /** Cancels the next retry and waits for the run in flight. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.loop[Symbol.asyncDispose]();
  }
}

// Returns an empty list when `drizzle.__drizzle_migrations` doesn't exist, as on a fresh database.
function appliedHashes(client: Queryable): ResultAsync<string[], QueryError> {
  return query<{ exists: boolean }>(
    client,
    "select to_regclass('drizzle.__drizzle_migrations') is not null as exists",
  ).andThen(({ rows }) =>
    rows[0]?.exists === true
      ? query<{ hash: string }>(client, "select hash from drizzle.__drizzle_migrations").map(
          ({ rows: hashes }) => hashes.map(({ hash }) => hash),
        )
      : okAsync<string[]>([]),
  );
}
