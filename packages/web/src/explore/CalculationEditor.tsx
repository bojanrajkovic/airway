import { valuesOf } from "@airway/contract/enum";
import {
  CalculationOp,
  type QuerySpec,
  type SpecParsed,
  type SpecRejected,
} from "@airway/contract/query/spec";
import { useState } from "react";
import { ColumnCombobox } from "./ColumnCombobox.tsx";
import { listColumnChoices, listOperationChoices, setCalculation } from "./draft.ts";
import { SelectField } from "./SelectField.tsx";

const OPERATIONS = valuesOf(CalculationOp);

/**
 * Resolves to the draft, the index of the calculation that the editor edits, and the function that
 * receives each edited draft. An `index` of `spec.calculations.length` edits a new calculation.
 */
type CalculationEditorProps = {
  spec: QuerySpec;
  index: number;
  onChange: (spec: QuerySpec) => void;
};

/**
 * Renders an Operation select and a Column combo box that edit one calculation.
 *
 * - The select lists every operation and disables the ones that `listOperationChoices` leaves out.
 * - The combo box lists the columns that `listColumnChoices` returns for the operation. The editor
 *   hides the combo box for COUNT, which takes no column.
 * - Choosing an operation keeps the chosen column if the operation can use it, and clears the
 *   field otherwise.
 * - The editor calls `onChange` when the operation and the column together form a calculation that
 *   `setCalculation` accepts. Until then, the draft stays as it was.
 */
export function CalculationEditor({
  spec,
  index,
  onChange,
}: CalculationEditorProps): React.JSX.Element {
  const current = spec.calculations[index];
  const [op, setOp] = useState(current?.op ?? null);
  const [column, setColumn] = useState(
    current !== undefined && "column" in current ? current.column : null,
  );
  const operations = listOperationChoices(spec, index);

  const save = (edited: SpecParsed | SpecRejected): void => {
    if (edited.kind === "parsed") {
      onChange(edited.spec);
    }
  };

  const edit = (nextOp: CalculationOp, nextColumn: string | null): void => {
    setOp(nextOp);
    setColumn(nextColumn);

    if (nextOp === CalculationOp.Count) {
      save(setCalculation(spec, index, { op: nextOp }));
    } else if (nextColumn !== null) {
      save(setCalculation(spec, index, { op: nextOp, column: nextColumn }));
    }
  };

  return (
    <>
      <SelectField
        items={OPERATIONS.map((one) => ({
          value: one,
          label: one,
          disabled: !operations.includes(one),
        }))}
        label="Operation"
        onChange={(next) => {
          const kept = listColumnChoices(spec, index, next).some(({ name }) => name === column);

          edit(next, kept ? column : null);
        }}
        placeholder="Choose an operation"
        value={op}
      />
      {op === null || op === CalculationOp.Count ? null : (
        <ColumnCombobox
          columns={listColumnChoices(spec, index, op)}
          // A new operation remounts the combo box, which clears the text typed for the previous operation.
          key={op}
          onChange={(name) => {
            edit(op, name);
          }}
          value={column}
        />
      )}
    </>
  );
}
