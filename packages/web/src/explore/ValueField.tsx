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

const WHOLE_NUMBER: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
// The field rounds to three decimals by default, which would change a value such as 0.0005.
const DECIMALS: Intl.NumberFormatOptions = { maximumFractionDigits: 6 };

/**
 * Resolves to the field's props.
 *
 * - `kind` is the kind of value that the field edits.
 * - `unit` is the display unit of a number, or undefined for a number without a unit.
 * - `value` is a number, a date as ISO text, or a time as ISO text. It's null before the reader
 *   enters a value.
 * - `onChange` receives each new value, or null when the reader empties the field.
 */
export type ValueFieldProps = {
  kind: "number" | "integer" | "date" | "timestamp";
  unit: string | undefined;
  value: number | string | null;
  onChange: (value: number | string | null) => void;
};

/**
 * Renders the field for a filter's or a having's value when the value is one number, date, or
 * time.
 *
 * - For a number, it renders a number field. The field's label has the display unit, such as
 *   "Value (L/min)". `onChange` receives the number when focus leaves the field or the reader
 *   presses Enter.
 * - For a date, it renders a date field.
 * - For a time, it renders a field for a date and a time to the second, in the home zone. The
 *   field formats both for the browser's locale. `onChange` receives the time as text with the
 *   zone's offset.
 */
export function ValueField({ kind, unit, value, onChange }: ValueFieldProps): React.JSX.Element {
  const zone = useHomeZone();

  switch (kind) {
    case "number":
    case "integer": {
      return (
        <NumberField
          formatOptions={kind === "integer" ? WHOLE_NUMBER : DECIMALS}
          label={unit === undefined ? "Value" : `Value (${unit})`}
          // An emptied field reports NaN.
          onChange={(next) => {
            onChange(Number.isNaN(next) ? null : next);
          }}
          value={typeof value === "number" ? value : Number.NaN}
        />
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
          // The text has the home zone's offset, such as 2026-12-02T02:00:00-05:00.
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
