import { MAX_NIGHTS, type QuerySpec } from "@airway/contract/query/spec";
import type { Granularity } from "@airway/contract/registry/define";
import { toCalendarDate } from "../lib/dates.ts";
import { DateRangePicker } from "../ui/aria/DateRangePicker.tsx";
import { ToggleButton } from "../ui/aria/ToggleButton.tsx";
import { ToggleButtonGroup } from "../ui/aria/ToggleButtonGroup.tsx";
import styles from "./Builder.module.css";
import { BuilderRow } from "./BuilderRow.tsx";
import { nightDates, setNights, type Ranged } from "./draft.ts";
import { nightsText, STEP_LABELS } from "./labels.ts";

const PRESETS = [7, 30, 90] as const;

/**
 * Resolves to the Nights row's props.
 *
 * - `draft` is the query that the row edits.
 * - `lastNight` is the night that ended this morning, which is where a preset's range ends.
 * - `resetStep` is the step that the last change of range replaced with Auto, or null.
 * - `onChange` receives the query with a new range and the step that the change replaced.
 */
export type NightsRowProps = {
  draft: QuerySpec;
  lastNight: Temporal.PlainDate;
  resetStep: Granularity | null;
  onChange: (ranged: Ranged) => void;
};

/**
 * Renders the builder's Nights row, which has the 7, 30, and 90 presets and a read-only picker for
 * the range's dates.
 *
 * - A preset sets the range to the most recent 7, 30, or 90 nights. The selected preset comes from
 *   the draft, so a range of another length leaves every preset unselected.
 * - The dates end at `lastNight` for a range of recent nights.
 * - While `resetStep` is set, a line under the row says which step the range replaced, such as
 *   "Step changed to Auto because a 30s step covers at most 7 nights."
 */
export function NightsRow({
  draft,
  lastNight,
  resetStep,
  onChange,
}: NightsRowProps): React.JSX.Element {
  const { nights } = draft;
  const { from, to } = nightDates(nights, lastNight);

  return (
    <BuilderRow label="Nights">
      {(labelId) => (
        <>
          <ToggleButtonGroup
            aria-labelledby={labelId}
            onSelectionChange={(keys) => {
              const last = PRESETS.find((one) => keys.has(one));

              // Pressing the selected preset reports an empty selection, so the range stays.
              if (last !== undefined) {
                setNights(draft, { last }).map(onChange);
              }
            }}
            selectedKeys={"last" in nights ? [nights.last] : []}
            selectionMode="single"
          >
            {PRESETS.map((count) => (
              <ToggleButton aria-label={`Last ${String(count)} nights`} id={count} key={count}>
                {count}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <DateRangePicker
            aria-label="Dates"
            isReadOnly
            value={{ start: toCalendarDate(from), end: toCalendarDate(to) }}
          />
          {resetStep === null ? null : (
            <p className={styles.notice}>
              Step changed to Auto because a {STEP_LABELS[resetStep]} step covers at most{" "}
              {nightsText(MAX_NIGHTS[resetStep])}.
            </p>
          )}
        </>
      )}
    </BuilderRow>
  );
}
