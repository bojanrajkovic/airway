import type { QuerySpec } from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import { useState } from "react";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import styles from "./Builder.module.css";
import { BuilderRow } from "./BuilderRow.tsx";
import { switchDataset, type Switched } from "./draft.ts";
import { removedMessage, STEP_LABELS } from "./labels.ts";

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
 * Renders the query builder's rows. After a dataset switch removes clauses or resets the step, a
 * line under the Dataset row lists the changes until the next edit. Shift+Enter anywhere in the builder
 * calls `onRun`.
 */
export function Builder({ draft, onChange, onRun }: BuilderProps): React.JSX.Element {
  const [switched, setSwitched] = useState<Switched | null>(null);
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
    </div>
  );
}
