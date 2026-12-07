import { LIMITS } from "@airway/contract/query/spec";
import { NumberField } from "../ui/aria/NumberField.tsx";
import { Tag, TagGroup } from "../ui/aria/TagGroup.tsx";

const WHOLE_NUMBER: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };

/** Resolves to the whole numbers of a list filter and the function that receives each new list. */
export type NumberChipsProps = {
  values: readonly number[];
  onChange: (values: number[]) => void;
};

/**
 * Renders a list of whole numbers as chips, with a number field that adds to the list.
 *
 * - Enter in the field adds the typed number, and so does moving focus out of the field. The field
 *   then empties. It ignores a number that's already in the list.
 * - A chip's × button removes its number, and so does Delete or Backspace on a focused chip.
 * - A list filter takes at most 50 values. At 50, the field is disabled.
 */
export function NumberChips({ values, onChange }: NumberChipsProps): React.JSX.Element {
  const full = values.length >= LIMITS.list;

  return (
    <>
      {values.length === 0 ? null : (
        <TagGroup
          aria-label="Values"
          onRemove={(keys) => {
            onChange(values.filter((one) => !keys.has(one)));
          }}
        >
          {values.map((one) => (
            <Tag id={one} key={one}>
              {String(one)}
            </Tag>
          ))}
        </TagGroup>
      )}
      <NumberField
        formatOptions={WHOLE_NUMBER}
        isDisabled={full}
        label="Add a value"
        onChange={(next) => {
          if (!Number.isNaN(next) && !values.includes(next)) {
            onChange([...values, next]);
          }
        }}
        // The value stays empty, so the field clears its text after it reports a number.
        value={Number.NaN}
      />
    </>
  );
}
