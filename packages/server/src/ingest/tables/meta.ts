// Reads and writes the meta table, and creates, swaps, and drops the schemas that a rebuild uses. A
// rebuild loads derived_next, renames derived to derived_old and derived_next to derived, and then
// drops derived_old.
import { createHash } from "node:crypto";
import { okAsync, type ResultAsync } from "neverthrow";
import { DERIVED_VERSION, derivedIndexes, derivedKeys, derivedTables } from "@airway/derived/ddl";
import { query, type Queryable, type QueryError } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";

/**
 * Stores the SHA-256 of the DDL that builds derived. Two images with the same hash define the same
 * tables, so either image's queries can read tables that the other built.
 */
export const DERIVED_SCHEMA_HASH = createHash("sha256")
  .update(derivedTables("derived") + derivedIndexes("derived") + derivedKeys("derived"))
  .digest("hex");

/**
 * Lists the states that derived.meta can be in:
 *
 * - `missing`: the table doesn't exist yet, because a rebuild hasn't swapped in.
 * - `empty`: the table has no row. A rebuild writes the row after it loads every other table, so a
 *   missing row means that the other tables are incomplete.
 * - `present`: the table has a row. `version` is the `derived_version` of the rebuild that built
 *   derived, and `schemaHash` is the `DERIVED_SCHEMA_HASH` of the image that ran that rebuild.
 */
export type StoredMeta =
  | { kind: "missing" }
  | { kind: "empty" }
  | { kind: "present"; version: number; schemaHash: string };

/**
 * Reads derived.meta on `client`. Returns `missing`, instead of a query error, when the table
 * doesn't exist.
 */
export function readMeta(client: Queryable): ResultAsync<StoredMeta, QueryError> {
  return query<{ exists: boolean }>(
    client,
    "select to_regclass('derived.meta') is not null as exists",
  ).andThen(({ rows }) =>
    rows[0]?.exists === true
      ? query<{ derived_version: number; schema_hash: string }>(
          client,
          "select derived_version, schema_hash from derived.meta",
        ).map(({ rows: [row] }): StoredMeta =>
          row === undefined
            ? { kind: "empty" }
            : { kind: "present", version: row.derived_version, schemaHash: row.schema_hash },
        )
      : okAsync<StoredMeta>({ kind: "missing" }),
  );
}

/**
 * Drops any derived_old or derived_next that a crashed rebuild left behind, and creates
 * derived_next's tables, without their indexes and foreign keys.
 */
export function prepareNext(client: Queryable): ResultAsync<void, QueryError> {
  return query(
    client,
    `drop schema if exists derived_old cascade;
     drop schema if exists derived_next cascade;
     ${derivedTables("derived_next")}`,
  ).map(() => undefined);
}

/**
 * Counts the nights in derived whose dates aren't in `folders`. Returns 0 when derived.nights
 * doesn't exist yet.
 */
export function countDroppedNights(
  client: Queryable,
  folders: readonly string[],
): ResultAsync<number, QueryError> {
  return query<{ exists: boolean }>(
    client,
    "select to_regclass('derived.nights') is not null as exists",
  ).andThen(({ rows }) =>
    rows[0]?.exists === true
      ? query<{ n: number }>(
          client,
          "select count(*)::int as n from derived.nights where not (night = any($1::date[]))",
          [folders],
        ).map((result) => result.rows[0]?.n ?? 0)
      : okAsync(0),
  );
}

/**
 * Inserts derived_next.meta's row, with this image's `DERIVED_VERSION` and `DERIVED_SCHEMA_HASH`.
 * Call it after every other table is loaded, because an empty meta table means that the tables are
 * incomplete.
 */
export function writeMeta(
  client: Queryable,
  builtAt: Temporal.Instant,
): ResultAsync<void, QueryError> {
  return query(
    client,
    "insert into derived_next.meta (derived_version, schema_hash, built_at) values ($1, $2, $3)",
    [DERIVED_VERSION, DERIVED_SCHEMA_HASH, builtAt.toString()],
  ).map(() => undefined);
}

/** Renames derived to derived_old and derived_next to derived in one statement, then drops derived_old. */
export function swapNext(client: Queryable, logger: Logger): ResultAsync<void, QueryError> {
  return query(
    client,
    `do $$ begin
       if to_regnamespace('derived') is not null then
         alter schema derived rename to derived_old;
       end if;
       alter schema derived_next rename to derived;
     end $$`,
  ).andThen(() =>
    query(client, "drop schema if exists derived_old cascade")
      .map(() => undefined)
      .orElse((error) => {
        // The swap committed, so the rebuild succeeded. The next rebuild drops derived_old.
        logger.warn({ error }, "derived_old not dropped");

        return okAsync(undefined);
      }),
  );
}

/**
 * Drops derived_next. Logs a failed drop and still succeeds, because the next rebuild drops any
 * leftover derived_next before it imports.
 */
export function discardNext(client: Queryable, logger: Logger): ResultAsync<void, never> {
  return query(client, "drop schema if exists derived_next cascade")
    .map(() => undefined)
    .orElse((error) => {
      logger.warn({ error }, "derived_next not dropped");

      return okAsync(undefined);
    });
}
