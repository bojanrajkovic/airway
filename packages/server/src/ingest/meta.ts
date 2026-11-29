// Reads derived.meta. A rebuild writes that table's one row after it loads every other table.
import { okAsync, type ResultAsync } from "neverthrow";
import type pg from "pg";
import { query, type QueryError } from "../db/query.ts";

/**
 * Lists the states that derived.meta can be in:
 *
 * - `missing`: the table doesn't exist yet, because a rebuild hasn't swapped in.
 * - `empty`: the table has no row. A Postgres crash or failover empties it, along with every other
 *   UNLOGGED table.
 * - `present`: the table has a row, and `version` is the `derived_version` of the rebuild that
 *   built derived.
 */
export type StoredMeta =
  | { kind: "missing" }
  | { kind: "empty" }
  | { kind: "present"; version: number };

/**
 * Reads derived.meta on `client`. Returns `missing`, instead of a query error, when the table
 * doesn't exist.
 */
export function readMeta(client: pg.ClientBase): ResultAsync<StoredMeta, QueryError> {
  return query<{ exists: boolean }>(
    client,
    "select to_regclass('derived.meta') is not null as exists",
  ).andThen(({ rows }) =>
    rows[0]?.exists === true
      ? query<{ derived_version: number }>(client, "select derived_version from derived.meta").map(
          ({ rows: [row] }): StoredMeta =>
            row === undefined
              ? { kind: "empty" }
              : { kind: "present", version: row.derived_version },
        )
      : okAsync<StoredMeta>({ kind: "missing" }),
  );
}
