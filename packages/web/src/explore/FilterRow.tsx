import { LIMITS, type QuerySpec } from "@airway/contract/query/spec";
import { Fragment, useEffect, useEffectEvent } from "react";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "../ui/aria/Button.tsx";
import { Tag, TagGroup } from "../ui/aria/TagGroup.tsx";
import { BuilderRow } from "./BuilderRow.tsx";
import { FilterEditor } from "./FilterEditor.tsx";
import styles from "./FilterRow.module.css";
import { formatFilterLabel } from "./labels.ts";
import { useClausePopover } from "./useClausePopover.tsx";
import {
  findMember,
  flipWord,
  layOutFilters,
  moveFilter,
  removeMember,
  toOuterGroup,
  type ConditionPath,
  type Join,
} from "./where.ts";

/**
 * Resolves to the props of `FilterRow`.
 *
 * - `draft` is the query that the row edits.
 * - `runRequests` is the number of times that the reader pressed Shift+Enter in the builder.
 * - `onChange` receives each edited query.
 */
type FilterRowProps = {
  draft: QuerySpec;
  runRequests: number;
  onChange: (draft: QuerySpec) => void;
};

/**
 * Renders the builder's Filters row, which reads as a sentence, such as
 * `type = Hypopnea and (duration ≥ 10 s or hour_of_night < 4)`.
 *
 * - Each filter is a chip. A click or Enter opens its editor. Delete, Backspace, or the chip's ×
 *   button removes it.
 * - Each word between two filters is a button that changes `and` to `or`, or `or` to `and`
 *   (`flipWord`). The button is disabled when the change would nest groups too deep.
 * - The + button before a closing bracket adds a filter inside the brackets. The add button at the
 *   end of the row adds a filter outside all the brackets.
 * - The popover's Move earlier and Move later buttons move a filter past its neighbor, into a group,
 *   or out of its group.
 * - Tab moves through the chips, their × buttons, and the other buttons in reading order. Each chip
 *   has its own `TagGroup`, so Tab also reaches the word buttons.
 */
export function FilterRow({ draft, runRequests, onChange }: FilterRowProps): React.JSX.Element {
  const zone = useHomeZone();
  const places = layOutFilters(draft.where);
  const chips = places.map(({ filter }) => formatFilterLabel(draft, filter, zone));
  const full = chips.length >= LIMITS.filters;
  const { setChip, openChip, openNew, close, remove, addButton, popover } =
    useClausePopover<ConditionPath>({
      noun: "filter",
      chips,
      max: LIMITS.filters,
      canAdd: true,
      newTarget: [toOuterGroup(draft.where).members.length],
      findPosition: (path) => {
        const position = places.findIndex((one) => one.path.join() === path.join());

        return position === -1 ? undefined : position;
      },
      findMove: (path, step) => {
        const moved = moveFilter(draft, path, step);

        return moved === undefined
          ? undefined
          : {
              target: moved.path,
              position: moved.position,
              apply: () => {
                onChange(moved.spec);
              },
            };
      },
      onRemove: (path) => {
        onChange(removeMember(draft, path));
      },
      renderEditor: (path) => <FilterEditor onChange={onChange} path={path} spec={draft} />,
    });

  const closePopover = useEffectEvent(close);

  // When Run removes brackets, the paths of the filters inside them change. The popover stores the
  // path of the filter that it edits, so this effect closes the popover on Shift+Enter.
  useEffect(() => {
    if (runRequests > 0) {
      closePopover();
    }
  }, [runRequests]);

  const renderWord = (join: Join): React.JSX.Element => {
    const flipped = flipWord(draft, join);

    return (
      <span className={styles.word}>
        <Button
          aria-label={`${join.word}, change to ${join.word === "and" ? "or" : "and"}`}
          isDisabled={flipped.kind === "rejected"}
          onPress={() => {
            if (flipped.kind === "parsed") {
              onChange(flipped.spec);
            }
          }}
          variant="quiet"
        >
          {join.word}
        </Button>
      </span>
    );
  };

  return (
    <BuilderRow label="Filters">
      {(labelId) => (
        <>
          {places.length === 0 ? null : (
            <div className={styles.sentence}>
              {places.map(({ path, join, opens, closes }, position) => (
                // Keys are positions, so after a move the chip at the new position already exists and
                // the popover can move under it.
                // oxlint-disable-next-line react/no-array-index-key -- a filter has no identity besides its place in the query
                <Fragment key={position}>
                  {join === null ? null : renderWord(join)}
                  <span className={styles.place}>
                    {opens === 0 ? null : (
                      <span className={styles.bracket}>{"(".repeat(opens)}</span>
                    )}
                    <TagGroup
                      aria-labelledby={labelId}
                      onRemove={() => {
                        remove?.(path);
                      }}
                    >
                      <Tag
                        id="filter"
                        onAction={() => {
                          openChip(path, position);
                        }}
                        ref={(element) => {
                          setChip(position, element);
                        }}
                        textValue={chips[position] ?? ""}
                      >
                        {chips[position]}
                      </Tag>
                    </TagGroup>
                    {closes.map((group) => (
                      <Fragment key={group.join()}>
                        <span className={styles.inside}>
                          <Button
                            aria-label="Add filter inside these brackets"
                            isDisabled={full}
                            onPress={({ target }) => {
                              const { members } = toOuterGroup(findMember(draft.where, group));

                              openNew([...group, members.length], target);
                            }}
                            variant="quiet"
                          >
                            +
                          </Button>
                        </span>
                        <span className={styles.bracket}>)</span>
                      </Fragment>
                    ))}
                  </span>
                </Fragment>
              ))}
            </div>
          )}
          {addButton}
          {popover}
        </>
      )}
    </BuilderRow>
  );
}
