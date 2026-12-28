import type { Column } from "@airway/contract/registry/define";
import { useId } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxList,
} from "@/components/ui/combobox";
import { Field, FieldLabel } from "@/components/ui/field";
import { ColumnOption } from "./ColumnOption.tsx";

/**
 * Resolves to the columns that the combo box lists, the name of the chosen column or null, and the
 * function that receives the chosen column's name. `onChange` receives null when the reader clears
 * the combo box.
 */
type ColumnComboboxProps = {
  columns: readonly Column[];
  value: string | null;
  onChange: (name: string | null) => void;
};

/**
 * Renders the Column combo box of a clause's editor. Each option is a `ColumnOption`, and typing
 * filters the options by column name.
 */
export function ColumnCombobox({
  columns,
  value,
  onChange,
}: ColumnComboboxProps): React.JSX.Element {
  const id = useId();

  return (
    <Field>
      <FieldLabel htmlFor={id}>Column</FieldLabel>
      <Combobox
        items={columns}
        itemToStringLabel={(column: Column) => column.name}
        onValueChange={(column) => {
          onChange(column?.name ?? null);
        }}
        value={columns.find((one) => one.name === value) ?? null}
      >
        {/* The input's arrow button has no accessible name, so the combo box leaves it out. */}
        <ComboboxInput id={id} showTrigger={false} />
        <ComboboxContent>
          <ComboboxEmpty>No columns found.</ComboboxEmpty>
          <ComboboxList>
            {(column: Column) => <ColumnOption column={column} key={column.name} />}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}
