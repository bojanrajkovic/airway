import type { AppStatus } from "@airway/contract/api/status";
import { MAX_NIGHTS, type Nights, type QuerySpec } from "@airway/contract/query/spec";
import type { Granularity } from "@airway/contract/registry/define";
import type { CalendarDate } from "@internationalized/date";
import { useState } from "react";
import { fromCalendarDate, toCalendarDate } from "../lib/dates.ts";
import { DateRangePicker } from "../ui/aria/DateRangePicker.tsx";
import { ToggleButton } from "../ui/aria/ToggleButton.tsx";
import { ToggleButtonGroup } from "../ui/aria/ToggleButtonGroup.tsx";
import styles from "./Builder.module.css";
import { BuilderRow } from "./BuilderRow.tsx";
import { toFixedRange, toNightDates, setNights, type Ranged } from "./draft.ts";
import { formatDatesLabel, formatNightCount, STEP_LABELS } from "./labels.ts";

const PRESETS = [7, 30, 90] as const;
const CUSTOM = "custom";

type DateRange = { start: CalendarDate; end: CalendarDate };

/**
 * Resolves to the Nights row's props.
 *
 * - `draft` is the query that the row edits.
 * - `lastNight` is the night that ended this morning, which is where a preset's range ends.
 * - `imported` is the first and last imported night, or null before the first import.
 * - `resetStep` is the step that the last change of range replaced with Auto, or null.
 * - `onChange` receives the query with a new range and the step that the change replaced.
 */
type NightsRowProps = {
  draft: QuerySpec;
  lastNight: Temporal.PlainDate;
  imported: AppStatus["nights"];
  resetStep: Granularity | null;
  onChange: (ranged: Ranged) => void;
};

/**
 * Renders the builder's Nights row, which has the presets 7, 30, 90, and Custom, and a date range
 * picker.
 *
 * - A numbered preset sets the range to the most recent 7, 30, or 90 nights. The selected preset
 *   comes from the draft. Two dates select Custom, and a range of another length leaves every
 *   preset unselected.
 * - The picker shows the range's dates. A range of recent nights ends at `lastNight`.
 * - Custom sets the range to the shown dates, each moved inside the imported nights.
 * - A range picked in the calendar goes to the draft at once. A typed range goes to the draft when
 *   focus leaves the picker. Each keystroke reports a whole range, so sending each one could
 *   replace the step while the reader types a month.
 * - The calendar disables the days outside the imported nights. For two dates outside them, the
 *   picker shows "The imported nights are Oct 24 – Dec 2, 2026." The range still goes to the draft.
 * - While `resetStep` is set, a line under the row says which step the range replaced, such as
 *   "Step changed to Auto because a 30s step covers at most 7 nights."
 */
export function NightsRow({
  draft,
  lastNight,
  imported,
  resetStep,
  onChange,
}: NightsRowProps): React.JSX.Element {
  const { nights } = draft;
  const dates = toNightDates(nights, lastNight);
  const shown: DateRange = { start: toCalendarDate(dates.from), end: toCalendarDate(dates.to) };
  // Holds the range that the reader typed until `save` sends it to the draft.
  const [typed, setTyped] = useState<DateRange | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const custom = typed !== null || !("last" in nights);

  const save = (range: DateRange | null): void => {
    if (range === null) {
      return;
    }

    // A range equal to the shown dates leaves a preset selected.
    if (range.start.compare(shown.start) === 0 && range.end.compare(shown.end) === 0) {
      setTyped(null);

      return;
    }

    const ranged = setNights(draft, {
      from: fromCalendarDate(range.start).toString(),
      to: fromCalendarDate(range.end).toString(),
    });

    if (ranged.kind === "rejected") {
      setTyped(range);

      return;
    }

    setTyped(null);
    onChange(ranged);
  };

  const choose = (next: Nights): void => {
    const ranged = setNights(draft, next);

    if (ranged.kind === "parsed") {
      onChange(ranged);
    }
  };

  return (
    <BuilderRow label="Nights">
      {(labelId) => (
        <>
          <ToggleButtonGroup
            aria-labelledby={labelId}
            onSelectionChange={(keys) => {
              const last = PRESETS.find((one) => keys.has(one));

              if (last !== undefined) {
                setTyped(null);
                choose({ last });
              } else if (keys.has(CUSTOM)) {
                choose(toFixedRange(dates, imported));
              }

              // Pressing the selected preset reports an empty selection, so the range stays.
            }}
            selectedKeys={[custom ? CUSTOM : nights.last]}
            selectionMode="single"
          >
            {PRESETS.map((count) => (
              <ToggleButton aria-label={`Last ${String(count)} nights`} id={count} key={count}>
                {count}
              </ToggleButton>
            ))}
            <ToggleButton id={CUSTOM}>Custom</ToggleButton>
          </ToggleButtonGroup>
          <DateRangePicker
            aria-label="Dates"
            errorMessage={({ validationDetails, validationErrors }) =>
              imported !== null &&
              (validationDetails.rangeUnderflow || validationDetails.rangeOverflow)
                ? `The imported nights are ${formatDatesLabel({ from: imported.first, to: imported.last })}.`
                : validationErrors.join(" ")
            }
            onBlur={() => {
              save(typed);
            }}
            // The calendar reports a picked range while it is open, and then it closes.
            onChange={calendarOpen ? save : setTyped}
            onOpenChange={setCalendarOpen}
            // Aria validation shows the error for a link's dates, which the reader never typed.
            validationBehavior="aria"
            value={typed ?? shown}
            {...(imported === null
              ? {}
              : {
                  minValue: toCalendarDate(imported.first),
                  maxValue: toCalendarDate(imported.last),
                })}
            // A preset's dates can reach outside the imported nights, and the picker shows them
            // without an error.
            {...(custom ? {} : { isInvalid: false })}
          />
          {resetStep === null ? null : (
            <p className={styles.notice}>
              Step changed to Auto because a {STEP_LABELS[resetStep]} step covers at most{" "}
              {formatNightCount(MAX_NIGHTS[resetStep])}.
            </p>
          )}
        </>
      )}
    </BuilderRow>
  );
}
