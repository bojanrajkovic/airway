import { valuesOf } from "@airway/contract/enum";
import { SortOrder, type Order, type QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { listOrderChoices } from "./draft.ts";
import { formatTargetLabel } from "./labels.ts";
import { SelectField } from "./SelectField.tsx";

/**
 * Resolves to the draft, the index of the order that the editor edits, and the function that
 * receives each edited draft. An `index` of `spec.orders.length` edits a new order.
 */
type OrderEditorProps = {
  spec: QuerySpec;
  index: number;
  onChange: (spec: QuerySpec) => void;
};

/**
 * Renders a Sort by select and a Direction toggle that edit one order.
 *
 * - The select lists the calculations and breakdowns that `listOrderChoices` returns.
 * - The toggle sets the direction to Ascending or Descending. A new order starts as Descending.
 * - Changing a field calls `onChange` with the edited draft. For a new order, the editor calls
 *   `onChange` only after Sort by has a value. That draft includes the new order.
 */
export function OrderEditor({ spec, index, onChange }: OrderEditorProps): React.JSX.Element {
  const current = spec.orders[index];
  // Stores the direction of a new order until Sort by has a value.
  const [pending, setPending] = useState(SortOrder.Descending);
  const direction = current?.order ?? pending;
  const choices = listOrderChoices(spec, index);

  const set = (order: Order): void => {
    onChange({ ...spec, orders: spec.orders.toSpliced(index, 1, order) });
  };

  return (
    <>
      <SelectField
        items={choices.map(formatTargetLabel).map((label) => ({ value: label, label }))}
        label="Sort by"
        onChange={(label) => {
          const target = choices.find((one) => formatTargetLabel(one) === label);

          if (target !== undefined) {
            set({ ...target, order: direction });
          }
        }}
        placeholder="Choose a calculation or a breakdown"
        value={current === undefined ? null : formatTargetLabel(current)}
      />
      <ToggleGroup
        aria-label="Direction"
        onValueChange={(values: string[]) => {
          const next = valuesOf(SortOrder).find((one) => values.includes(one));

          // When the reader presses the selected direction, the group reports an empty selection,
          // and the direction stays as it is.
          if (next !== undefined) {
            setPending(next);

            if (current !== undefined) {
              set({ ...current, order: next });
            }
          }
        }}
        spacing={0}
        value={[direction]}
        variant="outline"
      >
        <ToggleGroupItem value={SortOrder.Ascending}>Ascending</ToggleGroupItem>
        <ToggleGroupItem value={SortOrder.Descending}>Descending</ToggleGroupItem>
      </ToggleGroup>
    </>
  );
}
