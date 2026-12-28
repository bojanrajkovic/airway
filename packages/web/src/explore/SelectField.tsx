import { useId } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Resolves to the select's props.
 *
 * - `label` is the text of the label above the select. A select in a builder row has no label of
 *   its own, and `labelledBy` is the ID of the row's label.
 * - `items` lists each choice's value and the text that shows for it. A disabled choice can't be
 *   chosen.
 * - `value` is the chosen value, or null before the reader chooses one.
 * - `placeholder` is the text that the select shows while `value` is null.
 * - `onChange` receives each chosen value.
 */
type SelectFieldProps<Value extends string> = ({ label: string } | { labelledBy: string }) & {
  items: readonly { value: Value; label: string; disabled?: boolean }[];
  value: Value | null;
  placeholder?: string | undefined;
  onChange: (value: Value) => void;
};

/**
 * Renders a select that takes one value. With `label`, the select is as wide as its container and
 * has a label above it. With `labelledBy`, it's as wide as its text, and at least 176 px.
 */
export function SelectField<Value extends string>({
  items,
  value,
  placeholder,
  onChange,
  ...naming
}: SelectFieldProps<Value>): React.JSX.Element {
  const id = useId();

  const select = (
    <Select<Value>
      // The select shows each choice's label in the button, in place of its value.
      items={items}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      value={value}
    >
      <SelectTrigger
        {...("label" in naming
          ? { className: "w-full" }
          : { "aria-labelledby": naming.labelledBy, className: "min-w-44" })}
        id={id}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem disabled={item.disabled === true} key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return "label" in naming ? (
    <Field>
      <FieldLabel htmlFor={id}>{naming.label}</FieldLabel>
      {select}
    </Field>
  ) : (
    select
  );
}
