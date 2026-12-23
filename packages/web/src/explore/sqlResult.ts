import type { SqlResult } from "@airway/contract/api/sql";
import type { ColumnUnit } from "@airway/contract/registry/units";
import { toNumberOrNull } from "../ui/lineSeries.ts";
import type { TableColumn } from "../ui/ResultTable.tsx";

const MAX_DECIMALS = 3;

// A double represents 15 significant decimal digits exactly.
const DOUBLE_DIGITS = 15;

/** Returns the fewest decimals needed to write `value` exactly, up to three. */
function decimalsOf(value: number): number {
  // Float arithmetic returns 0.1 + 0.2 as 0.30000000000000004. Rounding to 15 significant digits
  // makes that 0.3, which needs one decimal.
  const exact = Number(value.toPrecision(DOUBLE_DIGITS));

  for (let decimals = 0; decimals < MAX_DECIMALS; decimals += 1) {
    if (Number(exact.toFixed(decimals)) === exact) {
      return decimals;
    }
  }

  return MAX_DECIMALS;
}

/**
 * Returns the unit of the number column at `index`. A SQL result doesn't include units, so `unit`
 * is an empty string. `decimals` is the most that any of the column's finite values needs, up to
 * three.
 */
function getNumberUnit({ rows }: SqlResult, index: number): ColumnUnit {
  const decimals = rows.map((row) => {
    const value = toNumberOrNull(row[index]);

    return value === null ? 0 : decimalsOf(value);
  });

  return { unit: "", decimals: Math.max(0, ...decimals) };
}

/**
 * Returns a SQL result's columns for `ResultTable` and `buildTableChart`. Each number column has
 * the unit that `getNumberUnit` returns, so the table and the charts round all of the column's
 * values to that unit's decimals.
 */
export function buildSqlColumns(result: SqlResult): TableColumn[] {
  return result.columns.map(({ name, kind }, index) => ({
    key: `c${String(index)}`,
    label: name,
    kind,
    ...(kind === "number" ? { unit: getNumberUnit(result, index) } : {}),
  }));
}
