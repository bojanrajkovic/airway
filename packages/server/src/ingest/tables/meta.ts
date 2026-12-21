// Reads derived.meta. A rebuild writes that table's one row after it loads every other table.
import { createHash } from "node:crypto";
import { okAsync, type ResultAsync } from "neverthrow";
import { derivedIndexes, derivedKeys, derivedTables } from "@airway/contract/derived/ddl";
import { query, type Queryable, type QueryError } from "../../db/query.ts";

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
 * - `empty`: the table has no row. A Postgres crash or failover empties it, along with every other
 *   UNLOGGED table.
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
