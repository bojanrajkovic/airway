import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../ui/aria/Button.tsx";
import { Dialog } from "../ui/aria/Dialog.tsx";
import { Popover } from "../ui/aria/Popover.tsx";
import { Tag, TagGroup } from "../ui/aria/TagGroup.tsx";
import { BuilderRow } from "./BuilderRow.tsx";
import styles from "./ClauseRow.module.css";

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
};

/**
 * Renders a builder row that lists a query's clauses of one kind as chips, with an add button.
 *
 * - A click or Enter on a chip opens a popover with the clause's editor. The add button opens the
 *   editor for a new clause.
 * - The arrow keys move between chips. Delete or Backspace removes the focused chip, and so does
 *   the chip's × button or the popover's Remove button.
 * - When the row has `onMove` and two or more chips, the popover has a Move earlier button at its
 *   top left and a Move later button at its top right. While either button has
 *   focus, the Left and Right arrow keys also move the clause. After a move, the popover stays
 *   open on the moved clause. When the popover closes, focus moves to that clause's chip.
 * - After the popover's Remove button removes a clause, focus moves to the chip that is now at its
 *   position, to the chip before it, or to the add button of an empty row.
 * - When the query has `max` clauses, the add button is disabled.
 * - When `canAdd` is false, the row hides the add button, except while a new clause's popover is
 *   open. The popover is anchored to the button.
 * - Below 640 px, the popover is as wide as the page and has a Done button.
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
}: ClauseRowProps): React.JSX.Element {
  const [target, setTarget] = useState<number | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [moved, setMoved] = useState(false);
  // Counts how many times the editor has opened. The count is the dialog's `key`, so each opening
  // remounts the editor's fields with the clause's current values.
  const [opened, setOpened] = useState(0);
  // The chip or add button that the popover opens under. It's state instead of a ref, so `Popover`
  // receives a new `triggerRef` after a move. React Aria then watches the size of the new chip and
  // repositions the popover after the browser lays out the moved chips.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const tags = useRef(new Map<number, HTMLElement>());
  const add = useRef<HTMLSpanElement>(null);
  const moveButtons = useRef<HTMLDivElement>(null);
  const full = chips.length >= max;
  // A new clause's popover is anchored to the add button, so the button stays until the popover closes.
  const showAdd = canAdd || (isOpen && adding);

  const open = (next: number): void => {
    // A new clause has no chip, so its popover opens under the add button.
    setAnchor(tags.current.get(next) ?? add.current);
    setAdding(next === chips.length);
    setMoved(false);
    setOpened((count) => count + 1);
    setTarget(next);
    setIsOpen(true);
  };

  // Closing leaves `target` set, so the editor stays in the popover while it fades out.
  const close = (): void => {
    setIsOpen(false);
  };

  // When the popover closes, React Aria focuses the element that opened it. That fails when the add
  // button is disabled or hidden. After a move, it focuses the wrong clause, because the chip that
  // opened the popover now shows another one. In both cases, `focusChip` focuses the edited
  // clause's chip. It waits a frame, because the popover holds focus until then.
  const focusChip = useEffectEvent((): number | undefined =>
    target !== null && (full || !canAdd || moved)
      ? requestAnimationFrame(() => tags.current.get(target)?.focus())
      : undefined,
  );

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
      : (index: number): void => {
          // Focus moves to the add button before the last chip is removed, because the tag group
          // unmounts with it.
          if (chips.length === 1) {
            add.current?.querySelector("button")?.focus();
          }

          setTarget(null);
          setIsOpen(false);
          onRemove(index);
        };

  const canMoveTo = (to: number): boolean => to >= 0 && to < chips.length;

  const move = (from: number, to: number): void => {
    onMove?.(from, to);
    setTarget(to);
    setAnchor(tags.current.get(to) ?? null);
    setMoved(true);

    // When the clause reaches either end of the row, one button becomes disabled and can't keep
    // focus. In the next frame, the callback focuses the other button, which is enabled by then.
    if (!canMoveTo(to - 1) || !canMoveTo(to + 1)) {
      requestAnimationFrame(() =>
        moveButtons.current?.querySelector<HTMLElement>("button:enabled")?.focus(),
      );
    }
  };

  const renderMoveButton = (text: string, from: number, to: number): React.JSX.Element => (
    <Button
      isDisabled={!canMoveTo(to)}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];

        // Ignore an arrow key pressed with a modifier, because the combination can be a browser
        // shortcut, such as Alt+Left for Back.
        if (
          step === undefined ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        ) {
          // React Aria stops the event here by default, and Escape must reach the popover to close it.
          event.continuePropagation();

          return;
        }

        event.preventDefault();

        if (canMoveTo(from + step)) {
          move(from, from + step);
        }
      }}
      onPress={() => {
        move(from, to);
      }}
      variant="secondary"
    >
      {text}
    </Button>
  );

  return (
    <BuilderRow label={label}>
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
                    open(index);
                  }}
                  ref={(element) => {
                    if (element === null) {
                      tags.current.delete(index);
                    } else {
                      tags.current.set(index, element);
                    }
                  }}
                  textValue={chip}
                >
                  {chip}
                </Tag>
              ))}
            </TagGroup>
          )}
          {showAdd ? (
            <span className={styles.add} ref={add}>
              <Button
                isDisabled={full}
                onPress={() => {
                  open(chips.length);
                }}
                variant="quiet"
              >
                <span aria-hidden>+</span> Add {noun}
              </Button>
            </span>
          ) : null}
          {children}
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
                aria-label={chips[target] === undefined ? `Add ${noun}` : `Edit ${chips[target]}`}
                className={styles.editor}
                key={opened}
              >
                {onMove === undefined || chips.length < 2 || target >= chips.length ? null : (
                  <div className={styles.move} ref={moveButtons}>
                    {renderMoveButton("Move earlier", target, target - 1)}
                    {renderMoveButton("Move later", target, target + 1)}
                  </div>
                )}
                {renderEditor(target, close)}
                <div className={styles.footer}>
                  {chips[target] === undefined || remove === undefined ? null : (
                    <span className={styles.remove}>
                      <Button
                        onPress={() => {
                          remove(target);

                          // The chip that opened the popover may be gone or may show another
                          // clause. Focus moves to the chip now at the removed chip's position, or
                          // to the chip before it if the removed chip was last. If the row is
                          // empty, focus moves to the add button. The callback waits a frame,
                          // because the popover holds focus until then.
                          requestAnimationFrame(() => {
                            const next =
                              tags.current.get(target) ??
                              tags.current.get(target - 1) ??
                              add.current?.querySelector("button");

                            next?.focus();
                          });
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
        </>
      )}
    </BuilderRow>
  );
}
