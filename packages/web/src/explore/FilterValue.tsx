import { valuesOf } from "@airway/contract/enum";
import { Membership, type Column, type FilterOperation } from "@airway/contract/registry/define";
import { NumberField } from "../ui/aria/NumberField.tsx";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import type { FilterFields } from "./draft.ts";
import { columnUnit, valueLabel } from "./labels.ts";

const LISTS: readonly FilterOperation[] = valuesOf(Membership);
const WHOLE_NUMBER: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
// The field rounds to three decimals by default, which would change a value such as 0.0005.
const DECIMALS: Intl.NumberFormatOptions = { maximumFractionDigits: 6 };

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
 * - A number column has a number field. Its label has the column's display unit, such as
 *   "Value (L/min)". The field reports the number when focus leaves it or the reader presses Enter.
 * - A column with fixed values has a select that lists each value by its name. For `in` and
 *   `not-in`, the select takes several values.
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
    case "integer": {
      if (list) {
        return null;
      }

      const unit = columnUnit(dataset, column);

      return (
        <NumberField
          formatOptions={column.kind === "integer" ? WHOLE_NUMBER : DECIMALS}
          label={unit === undefined ? "Value" : `Value (${unit})`}
          // An emptied field reports NaN.
          onChange={(next) => {
            onChange(Number.isNaN(next) ? null : next);
          }}
          value={typeof value === "number" ? value : Number.NaN}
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

    case "boolean":
    case "date":
    case "timestamp": {
      return null;
    }
  }
}
