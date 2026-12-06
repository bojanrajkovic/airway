// Converts results to display units.
// docs/data-model.md (Units) describes the stored and display units.
import type { Cell } from "@airway/contract/api/query";
import { toDisplay, type ColumnUnit } from "@airway/contract/registry/units";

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
