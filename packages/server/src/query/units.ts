// Finds the unit that a column's values are stored in, and converts results to display units.
// docs/data-model.md (Units) describes the stored and display units.
import type { Cell } from "@airway/contract/api/query";
import type { Column } from "@airway/contract/registry/define";
import { toDisplay, type ColumnUnit } from "@airway/contract/registry/units";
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

/**
 * Converts each number in `rows` from its column's stored unit to the display unit. A cell passes
 * through unchanged when its column has no stored unit, or when the cell isn't a number.
 */
export function toDisplayRows(
  rows: readonly Cell[][],
  columns: readonly { stored?: ColumnUnit }[],
): Cell[][] {
  return rows.map((row) =>
    row.map((cell, index) => {
      const stored = columns[index]?.stored;

      return typeof cell === "number" && stored !== undefined ? toDisplay(cell, stored) : cell;
    }),
  );
}
