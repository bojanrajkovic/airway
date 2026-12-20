// Runs the notes migrations at startup, under the advisory lock that polls and rebuilds take.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
import { errAsync, okAsync, ResultAsync, Result } from "neverthrow";
import type { AppContext } from "../runtime/context.ts";
import { inSpanAsync } from "../telemetry.ts";
import { withAdvisoryLock, type LockFailure } from "./lock.ts";
import { query, type Queryable, type QueryError } from "./query.ts";
import { ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED } from "../attributes.ts";

// When the lock wait times out, the migration fails with lock_unavailable, and startup tries again.
const LOCK_TIMEOUT = Temporal.Duration.from({ minutes: 5 });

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
 * Reports why `migrateNotes` stopped. It returns `migration_failed` when the migrations folder is
 * missing or unreadable, or when Postgres rejects a migration.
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
 * Applies the notes migrations in `folder` on the write pool. It waits up to `lockTimeout` for the
 * advisory lock. If the database has applied a migration that `folder` doesn't contain, it returns
 * `unknown_migration` before it applies any migration. Drizzle records each migration in
 * `drizzle.__drizzle_migrations`.
 */
export function migrateNotes(
  ctx: Pick<AppContext, "db">,
  { folder, lockTimeout = LOCK_TIMEOUT }: { folder: string; lockTimeout?: Temporal.Duration },
): ResultAsync<Migrated, MigrateError> {
  return inSpanAsync("notes.migrate", (span) =>
    readFolder(folder)
      .asyncAndThen((known) =>
        withAdvisoryLock(
          ctx.db.write.pool,
          { kind: "wait", timeout: lockTimeout },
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
                  migrate(drizzle({ client }), { migrationsFolder: folder }),
                  migrationFailed,
                ).map(() => ({ applied: known.length - before })),
              ),
        ),
      )
      .map((migrated) => {
        span.setAttribute(ATTR_AIRWAY_NOTES_MIGRATIONS_APPLIED, migrated.applied);

        return migrated;
      }),
  );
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
