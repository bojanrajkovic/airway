import { valuesOf } from "@airway/contract/enum";
import {
  getCalculationKind,
  formatCalculationLabel,
  type Calculation,
  type QuerySpec,
} from "@airway/contract/query/spec";
import { Comparison } from "@airway/contract/registry/define";
import { useState } from "react";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { datasetOf, setHaving } from "./draft.ts";
import { getCalculationUnit, OPERATION_LABELS } from "./labels.ts";
import { ValueField, type ValueFieldProps } from "./ValueField.tsx";

/**
 * Resolves to the draft, the index of the having that the editor edits, and the function that
 * receives each edited draft. An `index` of `spec.havings.length` edits a new having.
 */
type HavingEditorProps = {
  spec: QuerySpec;
  index: number;
  onChange: (spec: QuerySpec) => void;
};

/**
 * Renders the fields that edit one having, which are a Calculation select, an Operator select, and
 * a value field.
 *
 * - The Calculation select lists the query's calculations. A new having starts on the first one.
 * - The Operator select lists the comparisons. A new having starts on `>`.
 * - `ValueField` renders the value field for the kind of value that the calculation returns: a
 *   date for MIN or MAX of a date column, a time for MIN or MAX of a time column, and a number
 *   otherwise. Choosing another calculation keeps the value when the new calculation returns the
 *   same kind of value in the same unit, as when AVG(duration) replaces P95(duration). Otherwise,
 *   the editor clears the field.
 * - The editor calls `onChange` when the fields form a having that `setHaving` accepts. Until then,
 *   the draft stays as it was.
 */
export function HavingEditor({
  spec,
  index,
  onChange,
}: HavingEditorProps): React.JSX.Element | null {
  const current = spec.havings[index];
  const [label, setLabel] = useState(
    current === undefined
      ? null
      : formatCalculationLabel({ op: current.calculate_op, column: current.column }),
  );
  const [op, setOp] = useState(current?.op ?? Comparison.GreaterThan);
  const [value, setValue] = useState<number | string | null>(current?.value ?? null);
  const dataset = datasetOf(spec);
  const calculation =
    spec.calculations.find((one) => formatCalculationLabel(one) === label) ?? spec.calculations[0];

  const edit = (
    target: Calculation,
    nextOp: Comparison,
    nextValue: number | string | null,
  ): void => {
    setLabel(formatCalculationLabel(target));
    setOp(nextOp);
    setValue(nextValue);

    if (nextValue !== null) {
      const edited = setHaving(spec, index, {
        calculate_op: target.op,
        ...("column" in target ? { column: target.column } : {}),
        op: nextOp,
        value: nextValue,
      });

      if (edited.kind === "parsed") {
        onChange(edited.spec);
      }
    }
  };

  // A parsed spec has a calculation, so the editor always has one to show.
  if (calculation === undefined) {
    return null;
  }

  // The contract accepts any number for a count, so a count's field accepts decimals too.
  const fieldOf = (one: Calculation): Pick<ValueFieldProps, "kind" | "unit"> => {
    const kind = getCalculationKind(dataset, one);

    return { kind: kind === "integer" ? "number" : kind, unit: getCalculationUnit(spec, one) };
  };

  const field = fieldOf(calculation);

  return (
    <>
      <Select
        label="Calculation"
        onChange={(key) => {
          const next = spec.calculations.find((one) => formatCalculationLabel(one) === key);

          if (next !== undefined) {
            const { kind, unit } = fieldOf(next);

            edit(next, op, kind === field.kind && unit === field.unit ? value : null);
          }
        }}
        value={formatCalculationLabel(calculation)}
      >
        {spec.calculations.map(formatCalculationLabel).map((one) => (
          <SelectItem id={one} key={one}>
            {one}
          </SelectItem>
        ))}
      </Select>
      <Select
        label="Operator"
        onChange={(key) => {
          const next = valuesOf(Comparison).find((one) => one === key);

          if (next !== undefined) {
            edit(calculation, next, value);
          }
        }}
        value={op}
      >
        {valuesOf(Comparison).map((one) => (
          <SelectItem id={one} key={one}>
            {OPERATION_LABELS[one]}
          </SelectItem>
        ))}
      </Select>
      <ValueField
        // React remounts the field when the kind of value changes, and the remount clears the typed text.
        key={field.kind}
        kind={field.kind}
        onChange={(next) => {
          edit(calculation, op, next);
        }}
        unit={field.unit}
        value={value}
      />
    </>
  );
}
