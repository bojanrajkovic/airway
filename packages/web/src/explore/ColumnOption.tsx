import type { Column } from "@airway/contract/registry/define";
import { ComboboxItem } from "@/components/ui/combobox";
import { getColumnUnit } from "./labels.ts";

/** Resolves to the column that an option shows. */
type ColumnOptionProps = { column: Column };

/**
 * Renders a column as an option of a combo box. The first line has the column's name and unit, and
 * the registry's description is under it in smaller text. The option's value is the column, and its
 * accessible name is all of its text.
 */
export function ColumnOption({ column }: ColumnOptionProps): React.JSX.Element {
  const unit = getColumnUnit(column);

  return (
    <ComboboxItem className="flex-col items-stretch gap-0" value={column}>
      <span className="flex items-baseline justify-between gap-2">
        <span>{column.name}</span>
        {unit === undefined ? null : <span className="text-xs text-muted-foreground">{unit}</span>}
      </span>
      <span className="text-xs whitespace-normal text-muted-foreground">{column.description}</span>
    </ComboboxItem>
  );
}
