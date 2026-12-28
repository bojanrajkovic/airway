import { useId } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "@/components/ui/number-field";
import { DatePicker } from "../components/DatePicker.tsx";
import { useHomeZone } from "../lib/homeZone.tsx";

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
 * - For a date, it renders a button that opens a calendar.
 * - For a time, it renders the browser's field for a date and a time to the second, in the home
 *   zone. `onChange` receives the time as text with the zone's offset.
 */
export function ValueField({ kind, unit, value, onChange }: ValueFieldProps): React.JSX.Element {
  const zone = useHomeZone();
  const id = useId();

  switch (kind) {
    case "number":
    case "integer": {
      return (
        <Field>
          <FieldLabel htmlFor={id}>{unit === undefined ? "Value" : `Value (${unit})`}</FieldLabel>
          <NumberField
            format={kind === "integer" ? WHOLE_NUMBER : DECIMALS}
            id={id}
            onValueCommitted={onChange}
            value={typeof value === "number" ? value : null}
          >
            <NumberFieldGroup>
              <NumberFieldInput
                className="text-left"
                onKeyDown={(event) => {
                  // The field reports its number when focus leaves it, so Enter moves focus out and
                  // back. The builder's Shift+Enter handler also moves focus out and back before it
                  // runs the query.
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.currentTarget.blur();
                    event.currentTarget.focus();
                  }
                }}
              />
            </NumberFieldGroup>
          </NumberField>
        </Field>
      );
    }

    case "date": {
      return (
        <Field>
          <FieldLabel htmlFor={id}>Value</FieldLabel>
          <DatePicker
            id={id}
            onChange={(date) => {
              onChange(date === null ? null : date.toString());
            }}
            value={typeof value === "string" ? Temporal.PlainDate.from(value) : null}
          />
        </Field>
      );
    }

    case "timestamp": {
      return (
        <Field>
          <FieldLabel htmlFor={id}>Value</FieldLabel>
          <Input
            id={id}
            // `onChange` receives the time with the home zone's offset, such as
            // 2026-12-02T02:00:00-05:00.
            onChange={(event) => {
              onChange(
                event.target.value === ""
                  ? null
                  : Temporal.PlainDateTime.from(event.target.value)
                      .toZonedDateTime(zone)
                      .toString({ timeZoneName: "never" }),
              );
            }}
            // Without `max`, the field accepts a six-digit year, which Temporal can't read.
            max="9999-12-31T23:59:59"
            step={1}
            type="datetime-local"
            value={
              typeof value === "string"
                ? Temporal.Instant.from(value)
                    .toZonedDateTimeISO(zone)
                    .toPlainDateTime()
                    .toString({ smallestUnit: "second" })
                : ""
            }
          />
        </Field>
      );
    }
  }
}
