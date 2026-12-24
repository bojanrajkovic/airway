// Finds the stored unit of each metric that a SQL statement selects unchanged.
// docs/query.md (Raw SQL) lists the columns that have a unit.
import type { FieldDef } from "pg";
import type { Cell } from "@airway/contract/api/query";
import { DATASETS } from "@airway/contract/registry/datasets";
import { getMetricUnit } from "@airway/contract/registry/define";
import type { ColumnUnit } from "@airway/contract/registry/units";
import type { Statement } from "../db/run.ts";

/**
 * Lists every column in the derived schema. Each row contains the table's OID, the column's number,
 * the table's name, and the column's name. Run it in the same transaction as the statement whose
 * columns it identifies, because a rebuild gives every table a new OID.
 *
 * The query joins `pg_namespace` because `to_regnamespace` ignores the transaction's snapshot. If a
 * rebuild finished between the two statements, `to_regnamespace` would find the new schema.
 */
export const LIST_COLUMNS: Statement = {
  text: `select c.oid, a.attnum, c.relname, a.attname
           from pg_catalog.pg_attribute a
           join pg_catalog.pg_class c on c.oid = a.attrelid
           join pg_catalog.pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'derived'
            and c.relkind = 'r'
            and a.attnum > 0`,
};

/** Identifies a result column's source. Both IDs are 0 for a column that Postgres computes. */
type Source = Pick<FieldDef, "tableID" | "columnID">;

/** Maps `table.column` to the column's stored unit, for every metric in the registry. */
const STORED_UNITS: ReadonlyMap<string, ColumnUnit | undefined> = new Map(
  DATASETS.flatMap(({ name: table, columns }) =>
    columns.map((column) => [`${table}.${column.name}`, getMetricUnit(column)] as const),
  ),
);

/**
 * Returns the stored unit of the column that `source` identifies, using the rows that
 * `LIST_COLUMNS` returned. Returns undefined for a computed column, and for a column that isn't a
 * metric in the registry.
 */
export function findStoredUnit(
  { tableID, columnID }: Source,
  derivedColumns: readonly Cell[][],
): ColumnUnit | undefined {
  const found = derivedColumns.find(([oid, number]) => oid === tableID && number === columnID);

  return found === undefined
    ? undefined
    : STORED_UNITS.get(`${String(found[2])}.${String(found[3])}`);
}
