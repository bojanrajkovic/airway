import { valuesOf } from "@airway/contract/enum";
import { Membership, type Column, type FilterOperation } from "@airway/contract/registry/define";
import { useId } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatValueLabel } from "../lib/valueLabels.ts";
import { getColumnUnit } from "./labels.ts";
import { NumberChips } from "./NumberChips.tsx";
import { SelectField } from "./SelectField.tsx";
import { ValueField } from "./ValueField.tsx";
import type { FilterFields } from "./where.ts";

const LISTS: readonly FilterOperation[] = valuesOf(Membership);

/** Resolves to the value that the filter editor holds, or null before the reader enters one. */
export type EditedValue = NonNullable<FilterFields["value"]> | null;

/**
 * Resolves to the value input's props.
 *
 * - `column` is the column that the filter compares.
 * - `op` is the filter's operation, a comparison or a list operation.
 * - `value` is the filter's value, or null before the reader enters one.
 * - `onChange` receives each new value, or null when the reader empties the input.
 */
type FilterValueProps = {
  column: Column;
  op: FilterOperation;
  value: EditedValue;
  onChange: (value: EditedValue) => void;
};

/**
 * Renders the input for a filter's value. The column's kind and the operation pick the input.
 *
 * - A number, date, or time column has a `ValueField`. A number field's label has the column's
 *   display unit, such as "Value (L/min)".
 * - For `in` and `not-in` on a column of whole numbers, `NumberChips` lists the numbers as chips.
 * - A column with fixed values has a select that lists each value by its name. For `in` and
 *   `not-in`, the select takes several values.
 * - A yes/no column has a switch, whose label reads "True" or "False".
 */
export function FilterValue({
  column,
  op,
  value,
  onChange,
}: FilterValueProps): React.JSX.Element | null {
  const list = LISTS.includes(op);
  const id = useId();

  switch (column.kind) {
    case "number":
    case "integer":
    case "date":
    case "timestamp": {
      return column.kind === "integer" && list ? (
        <NumberChips
          onChange={onChange}
          values={Array.isArray(value) ? value.filter((one) => typeof one === "number") : []}
        />
      ) : (
        <ValueField
          kind={column.kind}
          onChange={onChange}
          unit={getColumnUnit(column)}
          value={typeof value === "number" || typeof value === "string" ? value : null}
        />
      );
    }

    case "enum": {
      const items = column.values.map((one) => ({ value: one, label: formatValueLabel(one) }));

      return list ? (
        <Field>
          <FieldLabel htmlFor={id}>Values</FieldLabel>
          <Select
            // The select shows each chosen value's label in the button, in place of the value.
            items={items}
            multiple
            onValueChange={(next: string[]) => {
              onChange(next);
            }}
            value={Array.isArray(value) ? value.map(String) : []}
          >
            <SelectTrigger className="w-full" id={id}>
              <SelectValue placeholder="Choose values" />
            </SelectTrigger>
            <SelectContent>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <SelectField
          items={items}
          label="Value"
          onChange={onChange}
          placeholder="Choose a value"
          value={typeof value === "string" ? value : null}
        />
      );
    }

    case "boolean": {
      return (
        <Label>
          <Switch checked={value === true} onCheckedChange={onChange} />
          {value === true ? "True" : "False"}
        </Label>
      );
    }
  }
}
