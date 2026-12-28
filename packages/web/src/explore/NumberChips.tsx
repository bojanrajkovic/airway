import { LIMITS } from "@airway/contract/query/spec";
import { useId, useState } from "react";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Chip } from "../components/Chip.tsx";

/** Resolves to the whole numbers of a list filter and the function that receives each new list. */
type NumberChipsProps = {
  values: readonly number[];
  onChange: (values: number[]) => void;
};

/**
 * Renders a list of whole numbers as chips, with a field that adds to the list.
 *
 * - Enter in the field adds the typed number, and so does moving focus out of the field. The field
 *   then empties. It ignores text that isn't a whole number and a number that's already in the
 *   list.
 * - A chip's remove button removes its number.
 * - A list filter takes at most 50 values. At 50, the field is disabled.
 */
export function NumberChips({ values, onChange }: NumberChipsProps): React.JSX.Element {
  const [text, setText] = useState("");
  const id = useId();
  const full = values.length >= LIMITS.list;

  const add = (): void => {
    const next = Number(text);

    setText("");

    // `Number` parses text such as 0x10 and 1e3, so the regex accepts only decimal digits.
    if (/^-?\d+$/v.test(text.trim()) && !values.includes(next)) {
      onChange([...values, next]);
    }
  };

  return (
    <>
      {values.length === 0 ? null : (
        <fieldset aria-label="Values" className="flex min-w-0 flex-wrap gap-1">
          {values.map((one) => (
            <Chip
              key={one}
              label={String(one)}
              onRemove={() => {
                onChange(values.filter((other) => other !== one));
              }}
            />
          ))}
        </fieldset>
      )}
      <Field>
        <FieldLabel htmlFor={id}>Add a value</FieldLabel>
        <Input
          disabled={full}
          id={id}
          inputMode="numeric"
          onBlur={add}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onKeyDown={(event) => {
            // Shift+Enter runs the query, and the builder then blurs the field, which adds the number.
            if (event.key === "Enter" && !event.shiftKey) {
              add();
            }
          }}
          value={text}
        />
      </Field>
    </>
  );
}
