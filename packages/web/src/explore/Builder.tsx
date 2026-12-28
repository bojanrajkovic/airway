import type { AppStatus } from "@airway/contract/api/status";
import { CalculationOp, LIMITS, countNights, type QuerySpec } from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import type { Granularity } from "@airway/contract/registry/define";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "@/components/ui/number-field";
import { formatCount } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { BreakdownEditor } from "./BreakdownEditor.tsx";
import { BuilderRow } from "./BuilderRow.tsx";
import { CalculationEditor } from "./CalculationEditor.tsx";
import { FilterRow } from "./FilterRow.tsx";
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
  formatHavingLabel,
  formatOrderLabel,
  formatRank,
  formatRemovedMessage,
  STEP_LABELS,
  summarizeSpec,
} from "./labels.ts";
import { NightsRow } from "./NightsRow.tsx";
import { OrderEditor } from "./OrderEditor.tsx";
import { SelectField } from "./SelectField.tsx";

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
 * - The Calculations, Breakdowns, Having, and Order rows show a chip for each clause. A chip opens a
 *   `CalculationEditor`, a `BreakdownEditor`, a `HavingEditor`, or an `OrderEditor`.
 * - The Filters row is a `FilterRow`.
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
 *   in the Limit field or in a clause's editor.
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
  const [runRequests, setRunRequests] = useState(0);
  const breakdownsRow = useRef<HTMLDivElement>(null);
  const run = useEffectEvent(onRun);
  const phone = useMediaQuery("(width < 640px)");
  // The rows stay shown below 640 px when the builder first rendered at 640 px or wider, so an open
  // editor stays anchored to its chip when the page narrows.
  const [editing, setEditing] = useState(!phone);
  const rowsId = useId();
  const limitId = useId();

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
      className="flex flex-col"
      onKeyDownCapture={(event) => {
        if (event.key === "Enter" && event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();

          // The Limit field and an editor's number field report their numbers on blur.
          if (event.target instanceof HTMLInputElement) {
            event.target.blur();
            event.target.focus();
          }

          setRunRequests((count) => count + 1);
        }
      }}
    >
      {phone ? (
        // A long summary wraps beside the Edit button, and the button stays level with the first line.
        <div className="flex items-start justify-between gap-3 py-2">
          <p className="m-0 min-w-0 wrap-anywhere">{summarizeSpec(draft, zone)}</p>
          <Button
            aria-controls={rowsId}
            aria-expanded={editing}
            onClick={() => {
              setEditing(!editing);
            }}
            variant="outline"
          >
            {editing ? "Done" : "Edit"}
          </Button>
        </div>
      ) : null}
      <div hidden={phone && !editing} id={rowsId}>
        <BuilderRow label="Dataset">
          {(labelId) => (
            <>
              <SelectField
                items={DATASETS.map(({ name }) => ({ value: name, label: name }))}
                labelledBy={labelId}
                onChange={(name) => {
                  const next = switchDataset(draft, name);

                  setSwitched(next);
                  setRangeReset(null);
                  onChange(next.spec);
                }}
                value={draft.dataset}
              />
              {notice === "" ? null : (
                <p className="m-0 basis-full text-xs text-muted-foreground">{notice}</p>
              )}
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
        <FilterRow draft={draft} onChange={edit} runRequests={runRequests} />
        <ClauseRow
          chips={draft.breakdowns}
          label="Breakdowns"
          max={LIMITS.breakdowns}
          noun="breakdown"
          ref={breakdownsRow}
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

              // Without breakdowns, removing the last having hides this row, so focus would fall back
              // to the page. The callback focuses the Breakdowns row's only button, Add breakdown.
              // The callback runs in the next frame, after the popover closes.
              if (draft.breakdowns.length === 0 && draft.havings.length === 1) {
                requestAnimationFrame(() =>
                  breakdownsRow.current?.querySelector("button")?.focus(),
                );
              }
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
            {rank === null ? null : <span className="text-xs text-muted-foreground">{rank}</span>}
            {/* The Limit field is at the end of the row. Below 640 px, it's on its own line. */}
            <div className="flex flex-1 items-center justify-end gap-2 max-sm:basis-full max-sm:justify-start">
              <Label className="font-normal text-muted-foreground" htmlFor={limitId}>
                Limit
              </Label>
              <NumberField
                className="w-24"
                format={WHOLE_NUMBER}
                id={limitId}
                max={LIMITS.limit}
                min={1}
                // An emptied field reports null, and the draft's limit stays as it was.
                onValueCommitted={(limit) => {
                  if (limit !== null) {
                    edit({ ...draft, limit });
                  }
                }}
                value={draft.limit}
              >
                <NumberFieldGroup>
                  <NumberFieldInput className="text-left" />
                </NumberFieldGroup>
              </NumberField>
            </div>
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
              <SelectField
                items={choices.map((choice) => ({
                  value: choice,
                  label: formatChoiceLabel(choice),
                }))}
                labelledBy={labelId}
                onChange={(step) => {
                  edit(setStep(draft, step));
                }}
                value={draft.granularity ?? "none"}
              />
              {draft.granularity === "auto" ? (
                <span className="text-xs text-muted-foreground">
                  Auto picks {STEP_LABELS[getAutoStep(draft)]} for{" "}
                  {formatCount(countNights(draft.nights), "night")}
                </span>
              ) : null}
            </>
          )}
        </BuilderRow>
      </div>
    </div>
  );
}
