import { isOneOf, valuesOf } from "@airway/contract/enum";
import { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision } from "@airway/contract/notes/values";
import { useEffect, useRef, useState } from "react";
import { fromCalendarDate, fromTime, toCalendarDate, toTime } from "../lib/dates.ts";
import { formatDayTime, nightLabel } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "../ui/aria/Button.tsx";
import { DatePicker } from "../ui/aria/DatePicker.tsx";
import { Form } from "react-aria-components/Form";
import { Radio, RadioGroup } from "../ui/aria/RadioGroup.tsx";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { TextArea } from "../ui/aria/TextField.tsx";
import { TimeField } from "../ui/aria/TimeField.tsx";
import { BackLink } from "./BackLink.tsx";
import { type FieldErrors, type NoteFormValues, placedTimes, toNoteInput } from "./noteInput.ts";
import styles from "./NoteForm.module.css";

const PRECISIONS: [DatePrecision, string][] = [
  [DatePrecision.Day, "Day"],
  [DatePrecision.Month, "Month"],
  [DatePrecision.Year, "Year"],
];

// React Aria sets data-invalid on the wrapper of a field with an error. The selector skips hidden
// inputs.
const FIRST_INVALID =
  '[data-invalid] :is(input, textarea, button, [role="spinbutton"]):not([tabindex="-1"], [type="hidden"])';

/**
 * Resolves to the form's page title, its starting values, and its state.
 *
 * - `pending` is true while the save runs. Save shows a spinner and ignores presses.
 * - `serverMessage` is the server's reason for rejecting the last save, or null.
 * - `onSubmitStart` runs at the start of each submit, before the checks.
 * - `onSubmit` receives the checked `notes.add` input.
 * - `onCancel` runs when the person presses Cancel.
 */
export type NoteFormProps = {
  title: string;
  initial: NoteFormValues;
  pending: boolean;
  serverMessage: string | null;
  onSubmitStart: () => void;
  onSubmit: (input: AddNote) => void;
  onCancel: () => void;
};

/**
 * Returns the line under First night, which shows the night's two dates, or the month or year that
 * the note is dated to.
 */
function datedTo(night: Temporal.PlainDate, precision: DatePrecision): string {
  switch (precision) {
    case DatePrecision.Day:
      return nightLabel(night);

    case DatePrecision.Month:
      return `Dated to ${night.toLocaleString("en-US", { month: "long", year: "numeric" })}`;

    case DatePrecision.Year:
      return `Dated to ${String(night.year)}`;
  }
}

/**
 * Renders the note form under a "← Notes" link and the page title. On submit, `toNoteInput` checks
 * the values. Each invalid field shows its message, and focus moves to the first one. The form
 * hides the time range for a note dated to the month or year.
 */
export function NoteForm({
  title,
  initial,
  pending,
  serverMessage,
  onSubmitStart,
  onSubmit,
  onCancel,
}: NoteFormProps): React.JSX.Element {
  const zone = useHomeZone();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submits, setSubmits] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const { firstNight, datePrecision } = values;
  const set = (changed: Partial<NoteFormValues>): void => {
    setValues((current) => ({ ...current, ...changed }));
  };

  const placed = placedTimes(values, zone);

  // Moves focus to the first invalid field after each submit that fails the checks.
  useEffect(() => {
    if (submits > 0) {
      form.current?.querySelector<HTMLElement>(FIRST_INVALID)?.focus();
    }
  }, [submits]);

  return (
    <div className={styles.page}>
      <BackLink />
      <h1 className={styles.title}>{title}</h1>
      <Form
        ref={form}
        aria-label="Note"
        className={`react-aria-Form ${styles.form}`}
        validationBehavior="aria"
        validationErrors={errors}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmitStart();
          toNoteInput(values, zone).match(
            (input) => {
              setErrors({});
              onSubmit(input);
            },
            (found) => {
              setErrors(found);
              setSubmits((count) => count + 1);
            },
          );
        }}
      >
        <div className={styles.pair}>
          <DatePicker
            name="firstNight"
            label="First night"
            value={firstNight === null ? null : toCalendarDate(firstNight)}
            onChange={(date) => {
              set({ firstNight: date === null ? null : fromCalendarDate(date) });
            }}
            {...(firstNight === null ? {} : { description: datedTo(firstNight, datePrecision) })}
          />
          <DatePicker
            name="lastNight"
            label="Last night (optional)"
            value={values.lastNight === null ? null : toCalendarDate(values.lastNight)}
            onChange={(date) => {
              set({ lastNight: date === null ? null : fromCalendarDate(date) });
            }}
          />
        </div>
        <div className={styles.pair}>
          <RadioGroup
            name="datePrecision"
            label="Date precision"
            orientation="horizontal"
            value={datePrecision}
            onChange={(picked) => {
              const precision = isOneOf(valuesOf(DatePrecision), picked)
                ? picked
                : DatePrecision.Day;

              // Only a note dated to the day can have a time range.
              set(
                precision === DatePrecision.Day
                  ? { datePrecision: precision }
                  : { datePrecision: precision, from: null, to: null },
              );
            }}
          >
            {PRECISIONS.map(([precision, label]) => (
              <Radio key={precision} value={precision}>
                {label}
              </Radio>
            ))}
          </RadioGroup>
          <Select
            name="category"
            label="Category"
            placeholder="Choose a category"
            value={values.category}
            onChange={(key) => {
              const { options } = AddNote.shape.category;

              set({ category: typeof key === "string" && isOneOf(options, key) ? key : null });
            }}
          >
            {AddNote.shape.category.options.map((category) => (
              <SelectItem key={category} id={category}>
                {category}
              </SelectItem>
            ))}
          </Select>
        </div>
        {datePrecision === DatePrecision.Day ? (
          <fieldset className={styles.times}>
            <legend className={styles.legend}>Time range (optional)</legend>
            <div className={styles.pair}>
              {(["from", "to"] as const).map((field) => {
                const time = values[field];
                const at = placed[field];

                return (
                  <TimeField
                    key={field}
                    name={field === "from" ? "startsAt" : "endsAt"}
                    label={field === "from" ? "From" : "To"}
                    granularity="second"
                    hourCycle={24}
                    value={time === null ? null : toTime(time)}
                    onChange={(picked) => {
                      const changed = picked === null ? null : fromTime(picked);

                      set(field === "from" ? { from: changed } : { to: changed });
                    }}
                    {...(at === null ? {} : { description: formatDayTime(at, zone) })}
                  />
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <TextArea
          name="body"
          label="Body"
          description="Markdown"
          placeholder="What happened on this night?"
          value={values.body}
          onChange={(body) => {
            set({ body });
          }}
        />
        {serverMessage === null ? null : (
          <p className={styles.serverMessage} role="alert">
            {serverMessage}
          </p>
        )}
        <div className={styles.buttons}>
          <Button type="submit" isPending={pending}>
            Save note
          </Button>
          <Button variant="secondary" onPress={onCancel}>
            Cancel
          </Button>
        </div>
      </Form>
    </div>
  );
}
