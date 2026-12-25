import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../ui/aria/Button.tsx";
import { Dialog } from "../ui/aria/Dialog.tsx";
import { Popover } from "../ui/aria/Popover.tsx";
import { MoveButtons } from "./MoveButtons.tsx";
import styles from "./useClausePopover.module.css";

/**
 * Resolves to one move of a clause.
 *
 * - `target` is the clause's place after the move.
 * - `position` is the position of the clause's chip after the move.
 * - `apply` makes the move.
 */
type ClauseMove<Target> = { target: Target; position: number; apply: () => void };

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
 * - `onRemove` removes a clause. Without it, the popover has no Remove button.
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
 * - `setChip` stores the element of the chip at a position. When the element is null, `setChip`
 *   deletes the stored element.
 * - `openChip` opens the popover that edits a clause, and places it under the chip at a position.
 * - `openNew` opens the popover for a new clause, under the button that adds it. The row's own add
 *   button calls it with `newTarget`.
 * - `close` closes the popover.
 * - `remove` closes the popover and removes a clause. It's undefined when the row has no `onRemove`.
 * - `addButton` is the add button, or null while the row hides it.
 * - `popover` is the popover with the clause's editor.
 */
type ClausePopover<Target> = {
  setChip: (position: number, element: HTMLElement | null) => void;
  openChip: (target: Target, position: number) => void;
  openNew: (target: Target, button: Element) => void;
  close: () => void;
  remove: ((target: Target) => void) | undefined;
  addButton: React.JSX.Element | null;
  popover: React.JSX.Element;
};

/**
 * Returns a builder row's add button, the popover that edits one of the row's clauses, and the
 * functions that the row calls to open the popover and remove a clause.
 *
 * - When the row has `findMove` and two or more chips, the popover has `MoveButtons`. After a move,
 *   the popover stays open on the moved clause. When the popover closes, focus moves to that
 *   clause's chip.
 * - After `remove` or the popover's Remove button removes a clause, focus moves to the chip that is
 *   now at the removed chip's position. If the removed chip was last, focus moves to the chip before
 *   it. If the row is empty, focus moves to the add button.
 * - When the query has `max` clauses, the add button is disabled.
 * - When `canAdd` is false, the row hides the add button. The button stays while a new clause's
 *   popover is open, because that popover is anchored to it.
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
  const [target, setTarget] = useState<{ clause: Target } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [moved, setMoved] = useState(false);
  // Counts how many times the editor has opened. The count is the dialog's `key`, so each opening
  // remounts the editor's fields with the clause's current values.
  const [opened, setOpened] = useState(0);
  // The chip or add button that the popover opens under. It's state instead of a ref, so `Popover`
  // receives a new `triggerRef` after a move. React Aria then watches the size of the new chip and
  // repositions the popover after the browser lays out the moved chips.
  const [anchor, setAnchor] = useState<Element | null>(null);
  const tags = useRef(new Map<number, HTMLElement>());
  const add = useRef<HTMLSpanElement>(null);
  const full = chips.length >= max;
  const showAdd = canAdd || (isOpen && adding);
  const position = target === null ? undefined : findPosition(target.clause);
  const chip = position === undefined ? undefined : chips[position];

  const open = (clause: Target, element: Element | null, isNew: boolean): void => {
    setAnchor(element);
    setAdding(isNew);
    setMoved(false);
    setOpened((count) => count + 1);
    setTarget({ clause });
    setIsOpen(true);
  };

  // Closing leaves `target` set, so the editor stays in the popover while it fades out.
  const close = (): void => {
    setIsOpen(false);
  };

  // When the popover closes, React Aria focuses the element that opened it. A disabled or hidden add
  // button can't receive focus. After a move, the chip that opened the popover shows a different
  // clause, so React Aria would focus the wrong chip. In both cases, `focusChip` focuses the edited
  // clause's chip. It does so in the next frame, because React Aria keeps focus inside the popover
  // while the popover is open.
  const focusChip = useEffectEvent((): number | undefined =>
    position !== undefined && (full || !canAdd || moved)
      ? requestAnimationFrame(() => tags.current.get(position)?.focus())
      : undefined,
  );

  // When the row adds the clause, React can unmount the button that opened the popover. For example,
  // the + button in a filter group is rendered again beside the group's new last chip. This effect
  // then moves the popover under the new clause's chip, and `focusChip` focuses that chip when the
  // popover closes. The effect waits a frame, because React Aria renders the new chip after the
  // effect runs.
  useEffect(() => {
    if (!isOpen || position === undefined || anchor?.isConnected !== false) {
      return undefined;
    }

    const frame = requestAnimationFrame(() => {
      setAnchor(tags.current.get(position) ?? null);
      setMoved(true);
    });

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [anchor, isOpen, position]);

  // This effect runs only when the popover opens or closes, so an edit in another row leaves focus
  // where it is.
  useEffect(() => {
    if (isOpen) {
      return undefined;
    }

    const frame = focusChip();

    return () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    };
  }, [isOpen]);

  const remove =
    onRemove === undefined
      ? undefined
      : (clause: Target): void => {
          const removed = findPosition(clause);

          setTarget(null);
          setIsOpen(false);
          onRemove(clause);

          // The chip that had focus may be gone or may show another clause, so the callback chooses
          // the chip or add button to focus. It runs in the next frame, because React Aria keeps
          // focus inside the popover while the popover is open.
          requestAnimationFrame(() => {
            const next =
              removed === undefined
                ? undefined
                : (tags.current.get(removed) ?? tags.current.get(removed - 1));

            (next ?? add.current?.querySelector("button"))?.focus();
          });
        };

  const move = (next: ClauseMove<Target>): void => {
    next.apply();
    setTarget({ clause: next.target });
    setAnchor(tags.current.get(next.position) ?? null);
    setMoved(true);
  };

  return {
    setChip: (at, element) => {
      if (element === null) {
        tags.current.delete(at);
      } else {
        tags.current.set(at, element);
      }
    },
    openChip: (clause, at) => {
      open(clause, tags.current.get(at) ?? null, false);
    },
    openNew: (clause, button) => {
      open(clause, button, true);
    },
    close,
    remove,
    addButton: showAdd ? (
      <span className={styles.add} ref={add}>
        <Button
          isDisabled={full}
          onPress={() => {
            // A new clause has no chip, so its popover opens under the add button.
            open(newTarget, add.current, true);
          }}
          variant="quiet"
        >
          <span aria-hidden>+</span> Add {noun}
        </Button>
      </span>
    ) : null,
    popover: (
      <Popover
        className={styles.popover}
        hideArrow
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        placement="bottom start"
        triggerRef={{ current: anchor }}
      >
        {target === null ? null : (
          <Dialog
            aria-label={chip === undefined ? `Add ${noun}` : `Edit ${chip}`}
            className={styles.editor}
            key={opened}
          >
            {findMove === undefined || chips.length < 2 || chip === undefined ? null : (
              <MoveButtons
                findMove={(step) => {
                  const next = findMove(target.clause, step);

                  return next === undefined
                    ? undefined
                    : () => {
                        move(next);
                      };
                }}
              />
            )}
            {renderEditor(target.clause, close)}
            <div className={styles.footer}>
              {position === undefined || onRemove === undefined ? null : (
                <span className={styles.remove}>
                  <Button
                    onPress={() => {
                      remove?.(target.clause);
                    }}
                    variant="secondary"
                  >
                    Remove {noun}
                  </Button>
                </span>
              )}
              <span className={styles.done}>
                <Button onPress={close} variant="secondary">
                  Done
                </Button>
              </span>
            </div>
          </Dialog>
        )}
      </Popover>
    ),
  };
}
