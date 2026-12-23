import { valuesOf } from "@airway/contract/enum";
import { SortOrder, type Order, type QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { ToggleButton } from "../ui/aria/ToggleButton.tsx";
import { ToggleButtonGroup } from "../ui/aria/ToggleButtonGroup.tsx";
import { listOrderChoices } from "./draft.ts";
import { formatTargetLabel } from "./labels.ts";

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
      <Select
        label="Sort by"
        onChange={(key) => {
          const target = choices.find((one) => formatTargetLabel(one) === key);

          if (target !== undefined) {
            set({ ...target, order: direction });
          }
        }}
        placeholder="Choose a calculation or a breakdown"
        value={current === undefined ? null : formatTargetLabel(current)}
      >
        {choices.map(formatTargetLabel).map((label) => (
          <SelectItem id={label} key={label}>
            {label}
          </SelectItem>
        ))}
      </Select>
      <ToggleButtonGroup
        aria-label="Direction"
        disallowEmptySelection
        onSelectionChange={(keys) => {
          const next = valuesOf(SortOrder).find((one) => keys.has(one));

          if (next !== undefined) {
            setPending(next);

            if (current !== undefined) {
              set({ ...current, order: next });
            }
          }
        }}
        selectedKeys={[direction]}
        selectionMode="single"
      >
        <ToggleButton id={SortOrder.Ascending}>Ascending</ToggleButton>
        <ToggleButton id={SortOrder.Descending}>Descending</ToggleButton>
      </ToggleButtonGroup>
    </>
  );
}
