import type { AppStatus } from "@airway/contract/api/status";
import { buildGroup, listFilters, type GroupWord } from "@airway/contract/query/condition";
import { CalculationOp, LIMITS, countNights, type QuerySpec } from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import type { Granularity } from "@airway/contract/registry/define";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { Button } from "../ui/aria/Button.tsx";
import { NumberField } from "../ui/aria/NumberField.tsx";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { ToggleButton } from "../ui/aria/ToggleButton.tsx";
import { ToggleButtonGroup } from "../ui/aria/ToggleButtonGroup.tsx";
import { BreakdownEditor } from "./BreakdownEditor.tsx";
import styles from "./Builder.module.css";
import { BuilderRow } from "./BuilderRow.tsx";
import { CalculationEditor } from "./CalculationEditor.tsx";
import { FilterEditor } from "./FilterEditor.tsx";
import { ClauseRow } from "./ClauseRow.tsx";
import { HavingEditor } from "./HavingEditor.tsx";
import {
  getAutoStep,
  listOrderChoices,
  removeBreakdown,
  removeCalculation,
  setStep,
  listStepChoices,
  switchDataset,
  type StepChoice,
  type Switched,
} from "./draft.ts";
import {
  formatCalculationChip,
  formatConditionLabel,
  formatHavingLabel,
  formatNightCount,
  formatOrderLabel,
  formatRank,
  formatRemovedMessage,
  STEP_LABELS,
  summarizeSpec,
} from "./labels.ts";
import { NightsRow } from "./NightsRow.tsx";
import { OrderEditor } from "./OrderEditor.tsx";
import { removeMember, toOuterGroup } from "./where.ts";

const WHOLE_NUMBER: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };

/** Returns a choice's label in the Step select, such as `Auto` or `Week`. */
const formatChoiceLabel = (choice: StepChoice): string =>
  choice === "auto" ? "Auto" : choice === "none" ? "None (totals only)" : STEP_LABELS[choice];

/**
 * Resolves to the builder's props.
 *
 * - `draft` is the query that the builder edits.
 * - `lastNight` is the night that ended this morning.
 * - `imported` is the first and last imported night, or null before the first import.
 * - `onChange` receives each edited draft.
 * - `onRun` runs the draft.
 */
type BuilderProps = {
  draft: QuerySpec;
  lastNight: Temporal.PlainDate;
  imported: AppStatus["nights"];
  onChange: (draft: QuerySpec) => void;
  onRun: () => void;
};

/**
 * Renders the query builder's Dataset, Calculations, Filters, Breakdowns, Having, Order, Nights,
 * and Step rows.
 *
 * - After a dataset switch removes clauses or resets the step, a line under the Dataset row lists
 *   the changes until the next edit.
 * - The Calculations, Filters, Breakdowns, Having, and Order rows show a chip for each clause. A
 *   chip opens a `CalculationEditor`, a `FilterEditor`, a `BreakdownEditor`, a `HavingEditor`, or
 *   an `OrderEditor`.
 * - While the query has two or more filters, the Filters row ends with a toggle. "Match all"
 *   combines the filters with AND, and "Match any" combines them with OR. When the reader adds a
 *   second filter, the toggle starts on "Match all".
 * - The Filters row shows a nested group as one chip. The reader can remove the group but can't edit
 *   it.
 * - The Having row appears while the query has breakdowns or a having.
 * - The Order row appears only while the query has breakdowns, and it ends with the Limit field. While
 *   the query has no orders, the row shows how the server ranks the groups, such as "Groups rank
 *   by COUNT, descending". While the query has two or
 *   more orders, each order's popover has Move earlier and Move later buttons.
 * - Havings, orders, and the limit act on groups. A query without breakdowns has one group, so it
 *   doesn't need the Having and Order rows.
 * - The Nights row is a `NightsRow`. After a change of range replaces the step with Auto, a line
 *   under the row names the replaced step until the next edit.
 * - While the step is Auto, a hint beside the Step select shows the step that Auto picks, such as
 *   "Auto picks Night for 30 nights".
 * - Shift+Enter anywhere in the builder calls `onRun`. By then, the draft includes a number typed
 *   in the Limit field or a date typed in the Nights row.
 * - Below 640 px, the builder hides its rows and shows a one-line summary of the draft and an Edit
 *   button. The button shows and hides the rows.
 */
export function Builder({
  draft,
  lastNight,
  imported,
  onChange,
  onRun,
}: BuilderProps): React.JSX.Element {
  const zone = useHomeZone();
  const [switched, setSwitched] = useState<Switched | null>(null);
  const [rangeReset, setRangeReset] = useState<Granularity | null>(null);
  const choices: StepChoice[] = ["auto", "none", ...listStepChoices(draft)];
  const notice =
    switched === null
      ? ""
      : [
          switched.removed.length === 0 ? "" : formatRemovedMessage(switched.removed),
          switched.resetStep === null
            ? ""
            : `Step changed to Auto because ${switched.spec.dataset} doesn’t have a ${STEP_LABELS[switched.resetStep]} step.`,
        ]
          .filter((line) => line !== "")
          .join(" ");
  const onlyCount =
    draft.calculations.length === 1 && draft.calculations[0]?.op === CalculationOp.Count;
  const rank = formatRank(draft);
  const outer = toOuterGroup(draft.where);
  const [runRequests, setRunRequests] = useState(0);
  const run = useEffectEvent(onRun);
  const phone = useMediaQuery("(width < 640px)");
  // The rows stay shown below 640 px when the builder first rendered at 640 px or wider, so an open
  // editor stays anchored to its chip when the page narrows.
  const [editing, setEditing] = useState(!phone);
  const rowsId = useId();

  // Shift+Enter calls `onRun` after the next render, so the draft includes the edit that the
  // focused field saved on blur.
  useEffect(() => {
    if (runRequests > 0) {
      run();
    }
  }, [runRequests]);

  // An edit clears the notices from the last dataset switch and the last change of range.
  const edit = (next: QuerySpec): void => {
    setSwitched(null);
    setRangeReset(null);
    onChange(next);
  };

  return (
    // This handler runs in the capture phase, so it handles Shift+Enter before a control inside the
    // builder can stop the event.
    <div
      className={styles.builder}
      onKeyDownCapture={(event) => {
        if (event.key === "Enter" && event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();

          // The Limit field and the Nights row's dates save on blur. A date segment is a spin button.
          if (
            event.target instanceof HTMLElement &&
            event.target.matches("input, [role=spinbutton]")
          ) {
            event.target.blur();
            event.target.focus();
          }

          setRunRequests((count) => count + 1);
        }
      }}
    >
      {phone ? (
        <div className={styles.summary}>
          <p className={styles.summaryText}>{summarizeSpec(draft, zone)}</p>
          <Button
            aria-controls={rowsId}
            aria-expanded={editing}
            onPress={() => {
              setEditing(!editing);
            }}
            variant="secondary"
          >
            {editing ? "Done" : "Edit"}
          </Button>
        </div>
      ) : null}
      <div hidden={phone && !editing} id={rowsId}>
        <BuilderRow label="Dataset">
          {(labelId) => (
            <>
              <Select
                aria-labelledby={labelId}
                // A custom className replaces React Aria's default class, so the function adds the default class back.
                className={({ defaultClassName }) => `${defaultClassName ?? ""} ${styles.select}`}
                onChange={(key) => {
                  const next = switchDataset(draft, String(key));

                  setSwitched(next);
                  setRangeReset(null);
                  onChange(next.spec);
                }}
                value={draft.dataset}
              >
                {DATASETS.map(({ name }) => (
                  <SelectItem id={name} key={name}>
                    {name}
                  </SelectItem>
                ))}
              </Select>
              {notice === "" ? null : <p className={styles.notice}>{notice}</p>}
            </>
          )}
        </BuilderRow>
        <ClauseRow
          chips={draft.calculations.map((one) => formatCalculationChip(draft, one))}
          renderEditor={(index) => <CalculationEditor index={index} onChange={edit} spec={draft} />}
          label="Calculations"
          max={LIMITS.calculations}
          noun="calculation"
          // A query needs a calculation, so a COUNT that is the only calculation can't be removed.
          {...(onlyCount
            ? {}
            : {
                onRemove: (index: number) => {
                  edit(removeCalculation(draft, index));
                },
              })}
        />
        <ClauseRow
          chips={outer.members.map((one) => formatConditionLabel(draft, one, zone))}
          label="Filters"
          // A group of several filters is one chip, and the limit counts every filter.
          max={outer.members.length + LIMITS.filters - listFilters(draft.where).length}
          noun="filter"
          onRemove={(index) => {
            edit(removeMember(draft, [index]));
          }}
          renderEditor={(index) => {
            const member = outer.members[index];

            // A group's popover has only the Remove button.
            return member === undefined || "column" in member ? (
              <FilterEditor onChange={edit} path={[index]} spec={draft} />
            ) : null;
          }}
        >
          {/* The combination applies only to two or more filters. */}
          {outer.members.length < 2 ? null : (
            <ToggleButtonGroup
              aria-label="Filter combination"
              disallowEmptySelection
              onSelectionChange={(keys) => {
                const word: GroupWord = keys.has("or") ? "or" : "and";

                edit({ ...draft, where: buildGroup({ ...outer, word }) });
              }}
              selectedKeys={[outer.word]}
              selectionMode="single"
            >
              <ToggleButton id="and">Match all</ToggleButton>
              <ToggleButton id="or">Match any</ToggleButton>
            </ToggleButtonGroup>
          )}
        </ClauseRow>
        <ClauseRow
          chips={draft.breakdowns}
          label="Breakdowns"
          max={LIMITS.breakdowns}
          noun="breakdown"
          onRemove={(index) => {
            edit(removeBreakdown(draft, index));
          }}
          renderEditor={(index, close) => (
            <BreakdownEditor
              index={index}
              // A breakdown has one field, so choosing a column closes the editor.
              onChange={(next) => {
                edit(next);
                close();
              }}
              spec={draft}
            />
          )}
        />
        {/* A having keeps or drops a whole group, and a query without breakdowns has one group. */}
        {draft.breakdowns.length === 0 && draft.havings.length === 0 ? null : (
          <ClauseRow
            chips={draft.havings.map((one) => formatHavingLabel(draft, one, zone))}
            label="Having"
            max={LIMITS.havings}
            noun="having"
            onRemove={(index) => {
              edit({ ...draft, havings: draft.havings.toSpliced(index, 1) });
            }}
            renderEditor={(index) => <HavingEditor index={index} onChange={edit} spec={draft} />}
          />
        )}
        {/* Orders rank the groups and the limit caps them, and a query without breakdowns has one group. */}
        {draft.breakdowns.length === 0 ? null : (
          <ClauseRow
            // The add button appears while a calculation or a breakdown has no order.
            canAdd={listOrderChoices(draft, draft.orders.length).length > 0}
            chips={draft.orders.map(formatOrderLabel)}
            label="Order"
            max={LIMITS.calculations + LIMITS.breakdowns}
            noun="order"
            onMove={(from, to) => {
              edit({
                ...draft,
                orders: draft.orders
                  .toSpliced(from, 1)
                  .toSpliced(to, 0, ...draft.orders.slice(from, from + 1)),
              });
            }}
            onRemove={(index) => {
              edit({ ...draft, orders: draft.orders.toSpliced(index, 1) });
            }}
            renderEditor={(index) => <OrderEditor index={index} onChange={edit} spec={draft} />}
          >
            {rank === null ? null : <span className={styles.hint}>{rank}</span>}
            <NumberField
              className={({ defaultClassName }) => `${defaultClassName ?? ""} ${styles.limit}`}
              formatOptions={WHOLE_NUMBER}
              label="Limit"
              maxValue={LIMITS.limit}
              minValue={1}
              // An emptied field reports NaN, and the draft's limit stays as it was.
              onChange={(limit) => {
                if (!Number.isNaN(limit)) {
                  edit({ ...draft, limit });
                }
              }}
              step={1}
              value={draft.limit}
            />
          </ClauseRow>
        )}
        <NightsRow
          draft={draft}
          imported={imported}
          lastNight={lastNight}
          onChange={({ spec, resetStep }) => {
            edit(spec);
            setRangeReset(resetStep);
          }}
          resetStep={rangeReset}
        />
        <BuilderRow label="Step">
          {(labelId) => (
            <>
              <Select
                aria-labelledby={labelId}
                // A custom className replaces React Aria's default class, so the function adds the default class back.
                className={({ defaultClassName }) => `${defaultClassName ?? ""} ${styles.select}`}
                onChange={(key) => {
                  const step = choices.find((choice) => choice === key);

                  if (step !== undefined) {
                    edit(setStep(draft, step));
                  }
                }}
                value={draft.granularity ?? "none"}
              >
                {choices.map((choice) => (
                  <SelectItem id={choice} key={choice}>
                    {formatChoiceLabel(choice)}
                  </SelectItem>
                ))}
              </Select>
              {draft.granularity === "auto" ? (
                <span className={styles.hint}>
                  Auto picks {STEP_LABELS[getAutoStep(draft)]} for{" "}
                  {formatNightCount(countNights(draft.nights))}
                </span>
              ) : null}
            </>
          )}
        </BuilderRow>
      </div>
    </div>
  );
}
