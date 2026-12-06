import { CalculationOp, LIMITS, nightCount, type QuerySpec } from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import { useState } from "react";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { BreakdownEditor } from "./BreakdownEditor.tsx";
import styles from "./Builder.module.css";
import { BuilderRow } from "./BuilderRow.tsx";
import { CalculationEditor } from "./CalculationEditor.tsx";
import { ClauseRow } from "./ClauseRow.tsx";
import {
  autoStep,
  removeBreakdown,
  removeCalculation,
  setStep,
  stepChoices,
  switchDataset,
  type StepChoice,
  type Switched,
} from "./draft.ts";
import { calculationChip, removedMessage, STEP_LABELS } from "./labels.ts";

/** Returns a choice's label in the Step select, such as `Auto` or `Week`. */
const choiceLabel = (choice: StepChoice): string =>
  choice === "auto" ? "Auto" : choice === "none" ? "None (totals only)" : STEP_LABELS[choice];

const nightsText = (count: number): string => (count === 1 ? "1 night" : `${String(count)} nights`);

/**
 * Resolves to the draft that the builder edits, the function that receives each edited draft, and
 * the function that runs the draft.
 */
export type BuilderProps = {
  draft: QuerySpec;
  onChange: (draft: QuerySpec) => void;
  onRun: () => void;
};

/**
 * Renders the query builder's Dataset, Calculations, Breakdowns, and Step rows. After a dataset
 * switch removes clauses or resets the step, a line under the Dataset row lists the changes until
 * the next edit. The Calculations row shows a chip for each calculation, and a chip opens a
 * `CalculationEditor`. The Breakdowns row shows a chip for each breakdown, and a chip opens a
 * `BreakdownEditor`. While the step is Auto, a hint beside the Step select shows the step that
 * Auto picks, such as "Auto picks Night for 30 nights". Shift+Enter anywhere in the builder calls
 * `onRun`.
 */
export function Builder({ draft, onChange, onRun }: BuilderProps): React.JSX.Element {
  const [switched, setSwitched] = useState<Switched | null>(null);
  const choices: StepChoice[] = ["auto", "none", ...stepChoices(draft)];
  const notice =
    switched === null
      ? ""
      : [
          switched.removed.length === 0 ? "" : removedMessage(switched.removed),
          switched.resetStep === null
            ? ""
            : `Step changed to Auto because ${switched.spec.dataset} doesn’t have a ${STEP_LABELS[switched.resetStep]} step.`,
        ]
          .filter((line) => line !== "")
          .join(" ");
  const onlyCount =
    draft.calculations.length === 1 && draft.calculations[0]?.op === CalculationOp.Count;

  // An edit other than a dataset switch clears the line that lists what the last switch removed.
  const edit = (next: QuerySpec): void => {
    setSwitched(null);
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
          onRun();
        }
      }}
    >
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
        chips={draft.calculations.map((one) => calculationChip(draft, one))}
        renderEditor={(index) => <CalculationEditor index={index} onChange={edit} spec={draft} />}
        label="Calculations"
        max={LIMITS.calculations}
        noun={{ one: "calculation", many: "calculations" }}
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
        chips={draft.breakdowns}
        label="Breakdowns"
        max={LIMITS.breakdowns}
        noun={{ one: "breakdown", many: "breakdowns" }}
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
                  {choiceLabel(choice)}
                </SelectItem>
              ))}
            </Select>
            {draft.granularity === "auto" ? (
              <span className={styles.hint}>
                Auto picks {STEP_LABELS[autoStep(draft)]} for {nightsText(nightCount(draft.nights))}
              </span>
            ) : null}
          </>
        )}
      </BuilderRow>
    </div>
  );
}
