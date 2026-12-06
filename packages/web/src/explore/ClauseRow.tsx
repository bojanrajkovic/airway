import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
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
 * - `noun` is the singular and plural name of a clause, such as `calculation` and `calculations`.
 * - `chips` lists the text of each clause's chip, in the query's order.
 * - `max` is the most clauses that the query can have.
 * - `canAdd` is false when no clause can be added, such as when every calculation and breakdown
 *   has an order. The row then hides the add button.
 * - `onRemove` removes the clause at an index. Without it, the chips have no × button and the
 *   popover has no Remove button.
 * - `renderEditor` renders the fields that edit the clause at `index`, and `close` closes the popover. An
 *   `index` of `chips.length` is a new clause. After the editor adds that clause, `index` is the
 *   new chip's index, so the popover stays open on the new chip.
 * - `children` is the content after the add button, such as the Order row's Limit field.
 */
export type ClauseRowProps = {
  label: string;
  noun: { one: string; many: string };
  chips: readonly string[];
  max: number;
  canAdd?: boolean;
  onRemove?: (index: number) => void;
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
 * - When the query has `max` clauses, the add button is disabled, and text beside it shows the
 *   count, such as "10 of 10 calculations".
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
  renderEditor,
  children,
}: ClauseRowProps): React.JSX.Element {
  const [target, setTarget] = useState<number | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  // Counts how many times the editor has opened. The count is the dialog's `key`, so each opening
  // remounts the editor's fields with the clause's current values.
  const [opened, setOpened] = useState(0);
  const anchor = useRef<HTMLElement | null>(null);
  const tags = useRef(new Map<number, HTMLElement>());
  const add = useRef<HTMLSpanElement>(null);
  const limitId = useId();
  const full = chips.length >= max;
  // A new clause's popover is anchored to the add button, so the button stays until the popover closes.
  const showAdd = canAdd || (isOpen && adding);

  const open = (next: number): void => {
    // A new clause has no chip, so its popover opens under the add button.
    anchor.current = tags.current.get(next) ?? add.current;
    setAdding(next === chips.length);
    setOpened((count) => count + 1);
    setTarget(next);
    setIsOpen(true);
  };

  // Closing leaves `target` set, so the editor stays in the popover while it fades out.
  const close = (): void => {
    setIsOpen(false);
  };

  // A disabled or hidden add button can't take focus when the popover closes, so focus moves to
  // the clause's chip. The popover holds focus until the next frame.
  const focusChip = useEffectEvent((): number | undefined =>
    target !== null && (full || !canAdd)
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
            <span ref={add}>
              <Button
                {...(full ? { "aria-describedby": limitId } : {})}
                isDisabled={full}
                onPress={() => {
                  open(chips.length);
                }}
                variant="quiet"
              >
                <span aria-hidden>+</span> Add {noun.one}
              </Button>
            </span>
          ) : null}
          {full && showAdd ? (
            <span className={styles.limit} id={limitId}>
              {String(chips.length)} of {String(max)} {noun.many}
            </span>
          ) : null}
          {children}
          <Popover
            className={styles.popover}
            hideArrow
            isOpen={isOpen}
            onOpenChange={setIsOpen}
            placement="bottom start"
            triggerRef={anchor}
          >
            {target === null ? null : (
              <Dialog
                aria-label={
                  chips[target] === undefined ? `Add ${noun.one}` : `Edit ${chips[target]}`
                }
                className={styles.editor}
                key={opened}
              >
                {renderEditor(target, close)}
                <div className={styles.footer}>
                  {chips[target] === undefined || remove === undefined ? null : (
                    <span className={styles.remove}>
                      <Button
                        onPress={() => {
                          remove(target);
                        }}
                        variant="secondary"
                      >
                        Remove {noun.one}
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
