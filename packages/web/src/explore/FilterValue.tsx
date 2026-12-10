import { valuesOf } from "@airway/contract/enum";
import { Membership, type Column, type FilterOperation } from "@airway/contract/registry/define";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { Switch } from "../ui/aria/Switch.tsx";
import { valueLabel } from "../lib/valueLabels.ts";
import type { FilterFields } from "./draft.ts";
import { columnUnit } from "./labels.ts";
import { NumberChips } from "./NumberChips.tsx";
import { ValueField } from "./ValueField.tsx";

const LISTS: readonly FilterOperation[] = valuesOf(Membership);

/** Resolves to the value that the filter editor holds, or null before the reader enters one. */
export type EditedValue = NonNullable<FilterFields["value"]> | null;

/**
 * Resolves to the value input's props.
 *
 * - `dataset` is the name of the column's dataset.
 * - `column` is the column that the filter compares.
 * - `op` is the filter's operation, a comparison or a list operation.
 * - `value` is the filter's value, or null before the reader enters one.
 * - `onChange` receives each new value, or null when the reader empties the input.
 */
export type FilterValueProps = {
  dataset: string;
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
  dataset,
  column,
  op,
  value,
  onChange,
}: FilterValueProps): React.JSX.Element | null {
  const list = LISTS.includes(op);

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
          unit={columnUnit(dataset, column)}
          value={typeof value === "number" || typeof value === "string" ? value : null}
        />
      );
    }

    case "enum": {
      const items = column.values.map((one) => (
        <SelectItem id={one} key={one}>
          {valueLabel(one)}
        </SelectItem>
      ));

      return list ? (
        <Select
          label="Values"
          onChange={(keys) => {
            onChange(keys.map(String));
          }}
          placeholder="Choose values"
          selectionMode="multiple"
          value={Array.isArray(value) ? value.map(String) : []}
        >
          {items}
        </Select>
      ) : (
        <Select
          label="Value"
          onChange={(key) => {
            onChange(key === null ? null : String(key));
          }}
          placeholder="Choose a value"
          value={typeof value === "string" ? value : null}
        >
          {items}
        </Select>
      );
    }

    case "boolean": {
      return (
        <Switch
          isSelected={value === true}
          onChange={(selected) => {
            onChange(selected);
          }}
        >
          {value === true ? "True" : "False"}
        </Switch>
      );
    }
  }
}
