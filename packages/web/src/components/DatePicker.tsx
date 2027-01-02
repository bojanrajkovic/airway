import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fromDate, toDate } from "../lib/dates.ts";
import { formatDayLabel } from "../lib/format.ts";

/**
 * Resolves to the picker's inputs. `id` is the button's ID, so a `<label>` can name the button. `value` is
 * null when no day is picked, and the button then shows `placeholder`. The calendar disables the days before `min` and after `max`.
 */
type DatePickerProps = {
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  value: Temporal.PlainDate | null;
  onChange: (date: Temporal.PlainDate | null) => void;
  min?: Temporal.PlainDate;
  max?: Temporal.PlainDate;
  placeholder?: string;
};

/**
 * Renders a button that shows the picked day and opens a calendar. A click on a day picks it and
 * closes the calendar. A click on the picked day clears it.
 */
export function DatePicker({
  value,
  onChange,
  min,
  max,
  placeholder = "Pick a date",
  ...button
}: DatePickerProps): React.JSX.Element {
  const [open, setOpen] = useState(false);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={<Button className="justify-start font-normal" variant="outline" {...button} />}
      >
        <CalendarIcon />
        {value === null ? (
          <span className="text-muted-foreground">{placeholder}</span>
        ) : (
          formatDayLabel(value, true)
        )}
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Calendar" className="w-auto p-0">
        <Calendar
          {...(value === null ? {} : { defaultMonth: toDate(value), selected: toDate(value) })}
          disabled={[
            ...(min === undefined ? [] : [{ before: toDate(min) }]),
            ...(max === undefined ? [] : [{ after: toDate(max) }]),
          ]}
          mode="single"
          onSelect={(date) => {
            onChange(date === undefined ? null : fromDate(date));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
