import { valuesOf } from "@airway/contract/enum";
import { Membership, type Column, type FilterOperation } from "@airway/contract/registry/define";
import { now } from "@internationalized/date";
import {
  fromCalendarDate,
  fromZonedDateTime,
  toCalendarDate,
  toZonedDateTime,
} from "../lib/dates.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { DateField } from "../ui/aria/DateField.tsx";
import { NumberField } from "../ui/aria/NumberField.tsx";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { Switch } from "../ui/aria/Switch.tsx";
import type { FilterFields } from "./draft.ts";
import { columnUnit, valueLabel } from "./labels.ts";
import { NumberChips } from "./NumberChips.tsx";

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
 * - For `in` and `not-in` on a column of whole numbers, `NumberChips` lists the numbers as chips.
 * - A column with fixed values has a select that lists each value by its name. For `in` and
 *   `not-in`, the select takes several values.
 * - A yes/no column has a switch, whose label reads "True" or "False".
 * - A date column has a date field.
 * - A time column has a field for a date and a time to the second, in the home zone. The field
 *   formats both for the browser's locale. The filter's text has the zone's offset.
 */
export function FilterValue({
  dataset,
  column,
  op,
  value,
  onChange,
}: FilterValueProps): React.JSX.Element | null {
  const zone = useHomeZone();
  const list = LISTS.includes(op);

  switch (column.kind) {
    case "number":
    case "integer": {
      if (list) {
        return (
          <NumberChips
            onChange={onChange}
            values={Array.isArray(value) ? value.filter((one) => typeof one === "number") : []}
          />
        );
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

    case "date": {
      return (
        <DateField
          label="Value"
          onChange={(date) => {
            onChange(date === null ? null : fromCalendarDate(date).toString());
          }}
          value={typeof value === "string" ? toCalendarDate(Temporal.PlainDate.from(value)) : null}
        />
      );
    }

    case "timestamp": {
      return (
        <DateField
          granularity="second"
          label="Value"
          // The filter's text has the home zone's offset, such as 2026-12-02T02:00:00-05:00.
          onChange={(time) => {
            onChange(
              time === null
                ? null
                : fromZonedDateTime(time)
                    .toZonedDateTimeISO(zone)
                    .toString({ timeZoneName: "never" }),
            );
          }}
          // An empty field takes its zone and its milliseconds from the placeholder.
          placeholderValue={now(zone).set({ millisecond: 0 })}
          value={
            typeof value === "string" ? toZonedDateTime(Temporal.Instant.from(value), zone) : null
          }
        />
      );
    }
  }
}
