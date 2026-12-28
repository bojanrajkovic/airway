import type { AppStatus } from "@airway/contract/api/status";
import { MAX_NIGHTS, type Nights, type QuerySpec } from "@airway/contract/query/spec";
import type { Granularity } from "@airway/contract/registry/define";
import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fromDate, toDate } from "../lib/dates.ts";
import { formatCount } from "../lib/format.ts";
import { BuilderRow } from "./BuilderRow.tsx";
import { toFixedRange, toNightDates, setNights, type Ranged } from "./draft.ts";
import { formatDatesLabel, STEP_LABELS } from "./labels.ts";

const PRESETS = [7, 30, 90] as const;
const CUSTOM = "custom";
const NOTICE = "m-0 basis-full text-xs text-muted-foreground";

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
 * Renders the builder's Nights row, which has the presets 7, 30, 90, and Custom, and a button that
 * shows the range's dates and opens a calendar.
 *
 * - A numbered preset sets the range to the most recent 7, 30, or 90 nights. The selected preset
 *   comes from the draft. Two dates select Custom, and a range of another length leaves every
 *   preset unselected.
 * - The button shows the range's dates. A range of recent nights ends at `lastNight`.
 * - Custom sets the range to the shown dates, each moved inside the imported nights.
 * - In the calendar, the first click picks one end of a new range. The second click picks the
 *   other end, sets the draft's range, and closes the calendar. A range equal to the shown dates
 *   leaves the preset selected.
 * - The calendar disables the days outside the imported nights. For two dates that reach outside
 *   them, such as a link's dates, a line under the row reads "The imported nights are Oct 24 –
 *   Dec 2, 2026."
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
  const label = formatDatesLabel(dates);
  const [calendarOpen, setCalendarOpen] = useState(false);
  // Holds the first day picked in the calendar until the second pick completes the range.
  const [start, setStart] = useState<Temporal.PlainDate | null>(null);
  const custom = !("last" in nights);
  // The row shows the line about the imported nights only for a custom range. A preset's dates can
  // reach outside the imported nights too.
  const outside =
    custom &&
    imported !== null &&
    (Temporal.PlainDate.compare(dates.from, imported.first) < 0 ||
      Temporal.PlainDate.compare(dates.to, imported.last) > 0);

  const choose = (next: Nights): void => {
    const ranged = setNights(draft, next);

    if (ranged.kind === "parsed") {
      onChange(ranged);
    }
  };

  const pick = (day: Temporal.PlainDate): void => {
    if (start === null) {
      setStart(day);

      return;
    }

    const [from, to] = Temporal.PlainDate.compare(start, day) <= 0 ? [start, day] : [day, start];

    setStart(null);
    setCalendarOpen(false);

    // A range equal to the shown dates leaves a preset selected.
    if (!from.equals(dates.from) || !to.equals(dates.to)) {
      choose({ from: from.toString(), to: to.toString() });
    }
  };

  return (
    <BuilderRow label="Nights">
      {(labelId) => (
        <>
          <ToggleGroup
            aria-labelledby={labelId}
            onValueChange={(values: string[]) => {
              const last = PRESETS.find((one) => values.includes(String(one)));

              if (last !== undefined) {
                choose({ last });
              } else if (values.includes(CUSTOM)) {
                choose(toFixedRange(dates, imported));
              }

              // Pressing the selected preset reports an empty selection, so the range stays.
            }}
            spacing={0}
            value={[custom ? CUSTOM : String(nights.last)]}
            variant="outline"
          >
            {PRESETS.map((count) => (
              <ToggleGroupItem
                aria-label={`Last ${String(count)} nights`}
                key={count}
                value={String(count)}
              >
                {count}
              </ToggleGroupItem>
            ))}
            <ToggleGroupItem value={CUSTOM}>Custom</ToggleGroupItem>
          </ToggleGroup>
          <Popover
            onOpenChange={(open) => {
              setCalendarOpen(open);
              setStart(null);
            }}
            open={calendarOpen}
          >
            <PopoverTrigger
              render={
                <Button aria-label={`Dates: ${label}`} className="font-normal" variant="outline" />
              }
            >
              <CalendarIcon />
              {label}
            </PopoverTrigger>
            <PopoverContent align="start" aria-label="Dates" className="w-auto p-0">
              <Calendar
                defaultMonth={toDate(dates.to)}
                disabled={
                  imported === null
                    ? []
                    : [{ before: toDate(imported.first) }, { after: toDate(imported.last) }]
                }
                mode="range"
                // The row keeps the picked days itself, so it reads only the clicked day.
                onSelect={(_, day) => {
                  pick(fromDate(day));
                }}
                selected={
                  start === null
                    ? { from: toDate(dates.from), to: toDate(dates.to) }
                    : { from: toDate(start), to: undefined }
                }
              />
            </PopoverContent>
          </Popover>
          {outside ? (
            <p className={NOTICE}>
              The imported nights are{" "}
              {formatDatesLabel({ from: imported.first, to: imported.last })}.
            </p>
          ) : null}
          {resetStep === null ? null : (
            <p className={NOTICE}>
              Step changed to Auto because a {STEP_LABELS[resetStep]} step covers at most{" "}
              {formatCount(MAX_NIGHTS[resetStep], "night")}.
            </p>
          )}
        </>
      )}
    </BuilderRow>
  );
}
