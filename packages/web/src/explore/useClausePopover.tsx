import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { PlusIcon } from "lucide-react";
import { Fragment, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Chip } from "../components/Chip.tsx";
import { MoveButtons } from "./MoveButtons.tsx";

/**
 * Resolves to one move of a clause.
 *
 * - `target` is the clause's place after the move.
 * - `apply` makes the move.
 */
type ClauseMove<Target> = { target: Target; apply: () => void };

/**
 * Resolves to the options that a builder row passes to `useClausePopover`. A `Target` is a clause's
 * place in the query, such as its index. A chip's position is its index among the row's chips.
 *
 * - `noun` is the singular name of a clause, such as `calculation`.
 * - `chips` lists the text of each clause's chip, in the order the row shows them.
 * - `max` is the most clauses that the query can have.
 * - `canAdd` is false when no clause can be added. The row then hides the add button.
 * - `newTarget` is the place where the add button adds a clause.
 * - `findPosition` returns the position of a clause's chip, or undefined for a clause that the
 *   query doesn't have yet.
 * - `findMove` returns the move that puts a clause one step earlier (-1) or later (1). It returns
 *   undefined when the clause can't move that way. Without `findMove`, the popover has no move
 *   buttons.
 * - `onRemove` removes a clause. Without it, the chips have no remove button and the popover has
 *   no Remove button.
 * - `renderEditor` renders the fields that edit a clause, and `close` closes the popover.
 */
type ClausePopoverOptions<Target> = {
  noun: string;
  chips: readonly string[];
  max: number;
  canAdd: boolean;
  newTarget: Target;
  findPosition: (target: Target) => number | undefined;
  findMove?: ((target: Target, step: -1 | 1) => ClauseMove<Target> | undefined) | undefined;
  onRemove?: ((target: Target) => void) | undefined;
  renderEditor: (target: Target, close: () => void) => React.ReactNode;
};

/**
 * Resolves to the parts that a builder row renders.
 *
 * - `renderChip` renders the chip at a position. The chip's text is a button that opens the popover
 *   that edits the clause at `target`.
 * - `renderAdd` renders a + button that opens the popover for a new clause at `target`. `key` tells
 *   the row's + buttons apart, and `label` is the button's accessible name.
 * - `close` closes the popover.
 * - `addButton` is the row's add button, or null while the row hides it.
 * - `popover` is the popover with the clause's editor.
 */
type ClausePopover<Target> = {
  renderChip: (target: Target, position: number) => React.JSX.Element;
  renderAdd: (key: string, target: Target, label: string) => React.JSX.Element;
  close: () => void;
  addButton: React.JSX.Element | null;
  popover: React.JSX.Element;
};

/**
 * Returns a builder row's chips, its add buttons, the popover that edits one of the row's clauses,
 * and the function that closes the popover.
 *
 * - The popover opens under the chip of the clause that it edits. For a new clause, it opens under
 *   the button that adds the clause, and it moves under the new chip when the editor adds the clause.
 * - When the row has `findMove` and two or more chips, the popover has `MoveButtons`. After a move,
 *   the popover stays open on the moved clause.
 * - When the popover closes, focus moves to the edited clause's chip. After the row's add button
 *   adds a clause, focus returns to that button if it's still enabled.
 * - Delete or Backspace on a chip removes its clause, and so do the chip's remove button and the
 *   popover's Remove button. Focus then moves to the chip that is now at the removed chip's
 *   position. If the removed chip was last, focus moves to the chip before it. If the row is empty,
 *   focus moves to the add button.
 * - When the query has `max` clauses, the add buttons are disabled.
 * - When `canAdd` is false, the row hides the add button. The button stays while a new clause's
 *   popover is open.
 * - Below 640 px, the popover is as wide as the page and has a Done button.
 */
export function useClausePopover<Target>({
  noun,
  chips,
  max,
  canAdd,
  newTarget,
  findPosition,
  findMove,
  onRemove,
  renderEditor,
}: ClausePopoverOptions<Target>): ClausePopover<Target> {
  // The handle connects the popover to the chips and add buttons, which render outside it.
  const handle = useMemo(() => PopoverPrimitive.createHandle(), []);
  const [target, setTarget] = useState<{ clause: Target } | null>(null);
  // The ID of the chip or add button that opened the popover.
  const [opener, setOpener] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  // Counts how many times the editor has opened. The count is the editor's `key`, so each opening
  // remounts the editor's fields with the clause's current values.
  const [opened, setOpened] = useState(0);
  const id = useId();
  const addId = `${id}-add`;
  const full = chips.length >= max;
  const adding = opener?.startsWith(addId) === true;
  const position = target === null ? undefined : findPosition(target.clause);
  const chip = position === undefined ? undefined : chips[position];

  const toChipId = (at: number): string => `${id}-chip-${String(at)}`;

  const open = (clause: Target, from: string): void => {
    setOpener(from);
    setOpened((count) => count + 1);
    setTarget({ clause });
  };

  // Closing leaves `target` set, so the editor stays in the popover while it fades out.
  const close = (): void => {
    setIsOpen(false);
  };

  const remove =
    onRemove === undefined
      ? undefined
      : (clause: Target): void => {
          const removed = findPosition(clause);

          setTarget(null);
          setIsOpen(false);
          onRemove(clause);

          // The chip that had focus may be gone or may show another clause, so the callback chooses
          // the chip or add button to focus. It runs in the next frame, after React renders the
          // row without the clause.
          requestAnimationFrame(() => {
            const next =
              removed === undefined
                ? null
                : (document.getElementById(toChipId(removed)) ??
                  document.getElementById(toChipId(removed - 1)));

            (next ?? document.getElementById(addId))?.focus();
          });
        };

  // Returns the element that receives focus when the popover closes. `true` leaves the choice to
  // the popover, which focuses the button that opened it. `false` leaves focus where it is.
  const findFocusAfterClose = (): HTMLElement | boolean => {
    // `remove` moves focus after it removes the clause.
    if (target === null) {
      return false;
    }

    const active = document.activeElement;

    // A click on a control outside the popover has already moved focus there. Moving focus back
    // would close the popover that the click opened.
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active.closest("[data-slot=popover-content]") === null
    ) {
      return false;
    }

    if (position === undefined) {
      return true;
    }

    const add = document.getElementById(addId);

    return opener === addId && add instanceof HTMLButtonElement && !add.disabled
      ? add
      : (document.getElementById(toChipId(position)) ?? true);
  };

  return {
    renderChip: (clause, at) => {
      const label = chips[at] ?? "";

      return (
        <Chip
          key={at}
          label={label}
          onRemove={
            remove === undefined
              ? undefined
              : () => {
                  remove(clause);
                }
          }
        >
          <PopoverTrigger
            handle={handle}
            id={toChipId(at)}
            onClick={() => {
              open(clause, toChipId(at));
            }}
            onKeyDown={(event) => {
              if (event.key === "Delete" || event.key === "Backspace") {
                remove?.(clause);
              }
            }}
          >
            {label}
          </PopoverTrigger>
        </Chip>
      );
    },
    renderAdd: (key, clause, label) => (
      <PopoverTrigger
        aria-label={label}
        disabled={full}
        handle={handle}
        id={`${addId}-${key}`}
        onClick={() => {
          open(clause, `${addId}-${key}`);
        }}
        render={<Button size="icon-xs" variant="ghost" />}
      >
        <PlusIcon />
      </PopoverTrigger>
    ),
    close,
    addButton:
      canAdd || (isOpen && adding) ? (
        <PopoverTrigger
          disabled={full}
          handle={handle}
          id={addId}
          onClick={() => {
            open(newTarget, addId);
          }}
          render={<Button size="sm" variant="ghost" />}
        >
          <PlusIcon /> Add {noun}
        </PopoverTrigger>
      ) : null,
    popover: (
      <Popover
        handle={handle}
        onOpenChange={setIsOpen}
        open={isOpen}
        // The popover opens under the edited clause's chip. For a new clause, it opens under the
        // button that the reader pressed.
        triggerId={position === undefined ? opener : toChipId(position)}
      >
        <PopoverContent
          align="start"
          aria-label={chip === undefined ? `Add ${noun}` : `Edit ${chip}`}
          className="max-sm:w-[calc(100vw-2rem)]"
          finalFocus={findFocusAfterClose}
        >
          {target === null ? null : (
            <Fragment key={opened}>
              {findMove === undefined || chips.length < 2 || chip === undefined ? null : (
                <MoveButtons
                  findMove={(step) => {
                    const next = findMove(target.clause, step);

                    return next === undefined
                      ? undefined
                      : () => {
                          next.apply();
                          setTarget({ clause: next.target });
                        };
                  }}
                />
              )}
              {renderEditor(target.clause, close)}
              {/* At 640 px and wider, a click outside the popover closes it, so the footer has only the Remove button. */}
              <div
                className={
                  position === undefined || remove === undefined
                    ? "flex justify-end border-t pt-2 sm:hidden"
                    : "flex justify-between gap-2 border-t pt-2"
                }
              >
                {position === undefined || remove === undefined ? null : (
                  <Button
                    className="text-destructive"
                    onClick={() => {
                      remove(target.clause);
                    }}
                    size="sm"
                    variant="outline"
                  >
                    Remove {noun}
                  </Button>
                )}
                <Button className="sm:hidden" onClick={close} size="sm" variant="outline">
                  Done
                </Button>
              </div>
            </Fragment>
          )}
        </PopoverContent>
      </Popover>
    ),
  };
}
