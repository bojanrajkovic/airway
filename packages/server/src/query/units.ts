// Finds the unit that a column's values are stored in. docs/data-model.md (Units) describes the
// stored and display units.
import type { Column } from "@airway/contract/registry/define";
import type { ColumnUnit } from "@airway/contract/registry/units";
import { COLUMN_UNITS } from "@airway/edf/columns";

const SIGNAL_UNITS = new Map<string, ColumnUnit>(
  COLUMN_UNITS.map(({ dataset, column_name, unit, decimals }) => [
    `${dataset}.${column_name}`,
    { unit, decimals },
  ]),
);

/**
 * Returns the unit and decimals that a metric column's values are stored in. A machine signal's
 * unit comes from `@airway/edf`'s `COLUMN_UNITS`, and a computed metric's unit comes from the
 * registry. A time or dimension column has no unit.
 */
export function storedUnit(dataset: string, column: Column): ColumnUnit | undefined {
  if (column.role !== "metric") {
    return undefined;
  }

  return column.unit === "from_header"
    ? SIGNAL_UNITS.get(`${dataset}.${column.name}`)
    : column.unit;
}
