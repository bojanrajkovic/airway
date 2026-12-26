import { Tag, TagGroup } from "../ui/aria/TagGroup.tsx";
import { BuilderRow } from "./BuilderRow.tsx";
import { useClausePopover } from "./useClausePopover.tsx";

/**
 * Resolves to a clause row's props.
 *
 * - `label` is the row's label, such as `Calculations`.
 * - `noun` is the singular name of a clause, such as `calculation`.
 * - `chips` lists the text of each clause's chip, in the query's order.
 * - `max` is the most clauses that the query can have.
 * - `canAdd` is false when no clause can be added, such as when every calculation and breakdown
 *   has an order. The row then hides the add button.
 * - `onRemove` removes the clause at an index. Without it, the chips have no × button and the
 *   popover has no Remove button.
 * - `onMove` moves the clause at index `from` to index `to`. `to` is always `from - 1` or
 *   `from + 1`. Without it, the popover has no Move earlier or Move later button.
 * - `renderEditor` renders the fields that edit the clause at `index`, and `close` closes the popover. An
 *   `index` of `chips.length` is a new clause. After the editor adds that clause, `index` is the
 *   new chip's index, so the popover stays open on the new chip.
 * - `children` is the content after the add button, such as the Order row's Limit field.
 * - `ref` receives the row's element.
 */
export type ClauseRowProps = {
  label: string;
  noun: string;
  chips: readonly string[];
  max: number;
  canAdd?: boolean;
  onRemove?: (index: number) => void;
  onMove?: (from: number, to: number) => void;
  renderEditor: (index: number, close: () => void) => React.ReactNode;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
};

/**
 * Renders a builder row that lists a query's clauses of one kind as chips, with an add button.
 *
 * - A click or Enter on a chip opens a popover with the clause's editor. The add button opens the
 *   editor for a new clause.
 * - The arrow keys move between chips. Delete or Backspace removes the focused chip, and so does
 *   the chip's × button or the popover's Remove button.
 * - The doc comment on `useClausePopover` describes the popover, the add button, and where focus
 *   goes after a move or a removal.
 */
export function ClauseRow({
  label,
  noun,
  chips,
  max,
  canAdd = true,
  onRemove,
  onMove,
  renderEditor,
  children,
  ref,
}: ClauseRowProps): React.JSX.Element {
  const { setChip, openChip, remove, addButton, popover } = useClausePopover<number>({
    noun,
    chips,
    max,
    canAdd,
    newTarget: chips.length,
    findPosition: (index) => (index < chips.length ? index : undefined),
    findMove:
      onMove === undefined
        ? undefined
        : (from, step) => {
            const to = from + step;

            return to < 0 || to >= chips.length
              ? undefined
              : {
                  target: to,
                  position: to,
                  apply: () => {
                    onMove(from, to);
                  },
                };
          },
    onRemove,
    renderEditor,
  });

  return (
    <BuilderRow label={label} ref={ref}>
      {(labelId) => (
        <>
          {chips.length === 0 ? null : (
            <TagGroup
              aria-labelledby={labelId}
              {...(remove === undefined
                ? {}
                : {
                    onRemove: (keys) => {
                      for (const key of keys) {
                        remove(Number(key));
                      }
                    },
                  })}
            >
              {chips.map((chip, index) => (
                <Tag
                  id={index}
                  // oxlint-disable-next-line react/no-array-index-key -- a clause has no identity besides its place in the query
                  key={index}
                  onAction={() => {
                    openChip(index, index);
                  }}
                  ref={(element) => {
                    setChip(index, element);
                  }}
                  textValue={chip}
                >
                  {chip}
                </Tag>
              ))}
            </TagGroup>
          )}
          {addButton}
          {children}
          {popover}
        </>
      )}
    </BuilderRow>
  );
}
