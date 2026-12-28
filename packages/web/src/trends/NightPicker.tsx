import { useQuery } from "@tanstack/react-query";
import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Api } from "../api/trpc.ts";
import { fromDate, toDate } from "../lib/dates.ts";
import { formatNightLabel } from "../lib/format.ts";
import { buildMonthQuery } from "./queries.ts";

// Draws a dot under the day's number. The selected day's background is dark, so its dot is light.
const DOT =
  "after:pointer-events-none after:absolute after:bottom-0.5 after:left-1/2 after:z-20 after:size-1 after:-translate-x-1/2 after:rounded-full after:bg-foreground after:content-[''] data-[selected=true]:after:bg-primary-foreground";

/**
 * `night` is the night that the page shows, and `first` is the first imported night. The calendar
 * disables the days before `first` and after `lastNight`.
 */
type NightPickerProps = {
  api: Api;
  night: Temporal.PlainDate;
  first: Temporal.PlainDate;
  lastNight: Temporal.PlainDate;
  onPick: (night: Temporal.PlainDate) => void;
};

/**
 * Renders a button that shows the dates of `night` and opens a calendar. A dot marks each day whose
 * night has figures. The calendar requests one month of summaries at a time. If a request fails,
 * that month has no dots, but the reader can still pick a day. Clicking a day closes the calendar
 * and, unless the day is `night`, calls `onPick`.
 */
export function NightPicker({
  api,
  night,
  first,
  lastNight,
  onPick,
}: NightPickerProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(night);
  const summary = useQuery(
    { ...buildMonthQuery(api.trpc, month), enabled: open },
    api.queryClient,
  ).data;
  const recorded = summary?.buckets.filter(({ summarizedNights }) => summarizedNights > 0) ?? [];

  return (
    <Popover
      onOpenChange={(next) => {
        setMonth(night);
        setOpen(next);
      }}
      open={open}
    >
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <CalendarIcon />
        {night.equals(lastNight) ? "Last night · " : ""}
        {formatNightLabel(night, night.year !== lastNight.year)}
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Calendar" className="w-auto p-0">
        <Calendar
          disabled={[{ before: toDate(first) }, { after: toDate(lastNight) }]}
          endMonth={toDate(lastNight)}
          mode="single"
          modifiers={{ recorded: recorded.map(({ start }) => toDate(start)) }}
          modifiersClassNames={{ recorded: DOT }}
          month={toDate(month)}
          onMonthChange={(date) => {
            setMonth(fromDate(date));
          }}
          onSelect={(date) => {
            const picked = fromDate(date);
            setOpen(false);

            if (!picked.equals(night)) {
              onPick(picked);
            }
          }}
          required
          selected={toDate(night)}
          // The dots cover only `month`, so a day from a neighboring month would look like a night
          // without data.
          showOutsideDays={false}
          startMonth={toDate(first)}
        />
      </PopoverContent>
    </Popover>
  );
}
