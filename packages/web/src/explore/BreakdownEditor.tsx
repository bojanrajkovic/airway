import type { QuerySpec } from "@airway/contract/query/spec";
import { ComboBox } from "../ui/aria/ComboBox.tsx";
import { ColumnOption } from "./ColumnOption.tsx";
import { listBreakdownChoices, setBreakdown } from "./draft.ts";

/**
 * Resolves to the draft, the index of the breakdown that the editor edits, and the function that
 * receives the edited draft. An `index` of `spec.breakdowns.length` edits a new breakdown.
 */
type BreakdownEditorProps = {
  spec: QuerySpec;
  index: number;
  onChange: (spec: QuerySpec) => void;
};

/**
 * Renders a Column combo box that lists the columns that `listBreakdownChoices` returns for the
 * breakdown. Choosing a column calls `onChange` with the draft that `setBreakdown` returns.
 */
export function BreakdownEditor({
  spec,
  index,
  onChange,
}: BreakdownEditorProps): React.JSX.Element {
  return (
    <ComboBox
      label="Column"
      menuTrigger="focus"
      onChange={(key) => {
        if (key === null) {
          return;
        }

        const edited = setBreakdown(spec, index, String(key));

        if (edited.kind === "parsed") {
          onChange(edited.spec);
        }
      }}
      value={spec.breakdowns[index] ?? null}
    >
      {listBreakdownChoices(spec, index).map((one) => (
        <ColumnOption column={one} key={one.name} />
      ))}
    </ComboBox>
  );
}
