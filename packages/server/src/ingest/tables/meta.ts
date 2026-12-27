// Reads and writes the meta table, and creates, swaps, and drops the schemas that a rebuild uses. A
// rebuild loads derived_next, renames derived to derived_old and derived_next to derived, and then
// drops derived_old.
import { createHash } from "node:crypto";
import {
  DERIVED_VERSION,
  buildDerivedIndexes,
  buildDerivedKeys,
  buildDerivedTables,
} from "@airway/derived/ddl";
import type { Queryable } from "../../db/query.ts";
import type { Logger } from "../../logger.ts";

/**
 * Stores the SHA-256 of the DDL that builds derived. Two images with the same hash define the same
 * tables, so either image's queries can read tables that the other built.
 */
export const DERIVED_SCHEMA_HASH = createHash("sha256")
  .update(
    buildDerivedTables("derived") + buildDerivedIndexes("derived") + buildDerivedKeys("derived"),
  )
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

/** Reads derived.meta on `client`. Returns `missing` when the table doesn't exist. */
export async function readMeta(client: Queryable): Promise<StoredMeta> {
  const { rows } = await client.query<{ exists: boolean }>(
    "select to_regclass('derived.meta') is not null as exists",
  );

  if (rows[0]?.exists !== true) {
    return { kind: "missing" };
  }

  const meta = await client.query<{ derived_version: number; schema_hash: string }>(
    "select derived_version, schema_hash from derived.meta",
  );
  const [row] = meta.rows;

  return row === undefined
    ? { kind: "empty" }
    : { kind: "present", version: row.derived_version, schemaHash: row.schema_hash };
}

/**
 * Drops any derived_old or derived_next that a crashed rebuild left behind, and creates
 * derived_next's tables, without their indexes and foreign keys.
 */
export async function prepareNext(client: Queryable): Promise<void> {
  await client.query(
    `drop schema if exists derived_old cascade;
     drop schema if exists derived_next cascade;
     ${buildDerivedTables("derived_next")}`,
  );
}

/**
 * Counts the nights in derived that have detail files and whose dates aren't in `importable`. Leaves
 * out the nights that have only the machine's daily summary, because every rebuild writes them from
 * the saved STR.edf days. Returns 0 when derived.nights doesn't exist yet.
 */
export async function countDroppedNights(
  client: Queryable,
  importable: readonly string[],
): Promise<number> {
  const { rows } = await client.query<{ exists: boolean }>(
    "select to_regclass('derived.nights') is not null as exists",
  );

  if (rows[0]?.exists !== true) {
    return 0;
  }

  // Reads arrived_at, because tables built under derived_version 1 have no has_details column.
  const counted = await client.query<{ n: number }>(
    "select count(*)::int as n from derived.nights where arrived_at is not null and not (night = any($1::date[]))",
    [importable],
  );

  return counted.rows[0]?.n ?? 0;
}

/**
 * Inserts derived_next.meta's row, with this image's `DERIVED_VERSION` and `DERIVED_SCHEMA_HASH`.
 * Call it after every other table is loaded, because an empty meta table means that the tables are
 * incomplete.
 */
export async function writeMeta(client: Queryable, builtAt: Temporal.Instant): Promise<void> {
  await client.query(
    "insert into derived_next.meta (derived_version, schema_hash, built_at) values ($1, $2, $3)",
    [DERIVED_VERSION, DERIVED_SCHEMA_HASH, builtAt.toString()],
  );
}

/** Renames derived to derived_old and derived_next to derived in one statement, then drops derived_old. */
export async function swapNext(client: Queryable, logger: Logger): Promise<void> {
  await client.query(
    `do $$ begin
       if to_regnamespace('derived') is not null then
         alter schema derived rename to derived_old;
       end if;
       alter schema derived_next rename to derived;
     end $$`,
  );

  try {
    await client.query("drop schema if exists derived_old cascade");
  } catch (error) {
    // The swap committed, so the rebuild succeeded. The next rebuild drops derived_old.
    logger.warn({ err: error }, "derived_old not dropped");
  }
}

/**
 * Drops derived_next. Logs a failed drop and still succeeds, because the next rebuild drops any
 * leftover derived_next before it imports.
 */
export async function discardNext(client: Queryable, logger: Logger): Promise<void> {
  try {
    await client.query("drop schema if exists derived_next cascade");
  } catch (error) {
    logger.warn({ err: error }, "derived_next not dropped");
  }
}
