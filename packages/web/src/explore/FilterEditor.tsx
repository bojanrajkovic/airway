import { valuesOf } from "@airway/contract/enum";
import type { QuerySpec, SpecParsed, SpecRejected } from "@airway/contract/query/spec";
import {
  Comparison,
  Membership,
  NullCheck,
  operationsFor,
  type FilterOperation,
} from "@airway/contract/registry/define";
import { useState } from "react";
import { ComboBox } from "../ui/aria/ComboBox.tsx";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { ColumnOption } from "./ColumnOption.tsx";
import { datasetOf } from "./draft.ts";
import { FilterValue, type EditedValue } from "./FilterValue.tsx";
import { OPERATION_LABELS } from "./labels.ts";
import { findMember, setFilter, type ConditionPath } from "./where.ts";

const NULL_CHECKS: readonly FilterOperation[] = valuesOf(NullCheck);
const LISTS: readonly FilterOperation[] = valuesOf(Membership);

/**
 * Returns `value` in the shape that `op` takes. A list operation takes a list, so one value becomes
 * a list of one. A comparison takes the first value of a list.
 */
function shapedFor(op: FilterOperation, value: EditedValue): EditedValue {
  if (value === null || NULL_CHECKS.includes(op)) {
    return value;
  }

  if (LISTS.includes(op)) {
    return Array.isArray(value) ? value : [value];
  }

  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/**
 * Resolves to the draft, the path of the filter that the editor edits, and the function that
 * receives each edited draft. When the last index of `path` equals the number of
 * members in the group, the editor adds a new filter.
 */
type FilterEditorProps = {
  spec: QuerySpec;
  path: ConditionPath;
  onChange: (spec: QuerySpec) => void;
};

/**
 * Renders the fields that edit one filter, which are a Column combo box, an Operator select, and a
 * value input.
 *
 * - The combo box lists every column of the dataset. Choosing a column clears the value. The
 *   operator stays if the column allows it, and otherwise it becomes `=`. A filter on a yes/no
 *   column starts as true.
 * - The select lists the operators that `operationsFor` returns for the column.
 * - Changing between a comparison and a list operator keeps the value: one value becomes a list of
 *   one, and a list becomes its first value.
 * - `FilterValue` renders the value input. The editor hides the input for `exists` and
 *   `does-not-exist`.
 * - The editor calls `onChange` when the fields form a filter that `setFilter` accepts. Until then,
 *   the draft stays as it was.
 */
export function FilterEditor({ spec, path, onChange }: FilterEditorProps): React.JSX.Element {
  const member = findMember(spec.where, path);
  const current = member !== undefined && "column" in member ? member : undefined;
  const [name, setName] = useState<string | null>(current?.column ?? null);
  const [op, setOp] = useState<FilterOperation | null>(current?.op ?? null);
  const [value, setValue] = useState<EditedValue>(
    current !== undefined && "value" in current ? current.value : null,
  );
  const dataset = datasetOf(spec);
  const column = dataset.columns.find((one) => one.name === name);
  const operations = column === undefined ? [] : operationsFor(column);

  const save = (edited: SpecParsed | SpecRejected): void => {
    if (edited.kind === "parsed") {
      onChange(edited.spec);
    }
  };

  const edit = (nextName: string, nextOp: FilterOperation, nextValue: EditedValue): void => {
    setName(nextName);
    setOp(nextOp);
    setValue(nextValue);

    if (NULL_CHECKS.includes(nextOp)) {
      save(setFilter(spec, path, { column: nextName, op: nextOp }));
    } else if (nextValue !== null) {
      save(setFilter(spec, path, { column: nextName, op: nextOp, value: nextValue }));
    }
  };

  return (
    <>
      <ComboBox
        label="Column"
        menuTrigger="focus"
        onChange={(key) => {
          const next = dataset.columns.find((one) => one.name === key);

          if (next !== undefined) {
            const kept = op !== null && operationsFor(next).includes(op);

            // A switch always shows a value, so a filter on a yes/no column starts as true.
            edit(next.name, kept ? op : Comparison.Equal, next.kind === "boolean" ? true : null);
          }
        }}
        value={name}
      >
        {dataset.columns.map((one) => (
          <ColumnOption column={one} key={one.name} />
        ))}
      </ComboBox>
      {column === undefined || op === null ? null : (
        <>
          <Select
            label="Operator"
            onChange={(key) => {
              const next = operations.find((one) => one === key);

              if (next !== undefined) {
                edit(column.name, next, shapedFor(next, value));
              }
            }}
            value={op}
          >
            {operations.map((one) => (
              <SelectItem id={one} key={one}>
                {OPERATION_LABELS[one]}
              </SelectItem>
            ))}
          </Select>
          {NULL_CHECKS.includes(op) ? null : (
            <FilterValue
              column={column}
              // A new column remounts the input, which clears the text typed for the previous column.
              key={column.name}
              onChange={(next) => {
                edit(column.name, op, next);
              }}
              op={op}
              value={value}
            />
          )}
        </>
      )}
    </>
  );
}
