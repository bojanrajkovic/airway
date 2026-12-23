import { isOneOf, valuesOf } from "@airway/contract/enum";
import { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import { useEffect, useRef, useState } from "react";
import { fromCalendarDate, fromTime, toCalendarDate, toTime } from "../lib/dates.ts";
import { formatDayTime, formatNightLabel } from "../lib/format.ts";
import type { InstantRange } from "./toInstantRange.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
import { Button } from "../ui/aria/Button.tsx";
import { DatePicker } from "../ui/aria/DatePicker.tsx";
import { Form } from "react-aria-components/Form";
import { Radio, RadioGroup } from "../ui/aria/RadioGroup.tsx";
import { Select, SelectItem } from "../ui/aria/Select.tsx";
import { TextArea } from "../ui/aria/TextField.tsx";
import { TimeField } from "../ui/aria/TimeField.tsx";
import { BackLink } from "./BackLink.tsx";
import {
  type FieldErrors,
  type NoteFormValues,
  type InputInvalid,
  type InputReady,
  placeTimes,
  hasSameTiming,
  toBodyInput,
  toNoteInput,
} from "./noteInput.ts";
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
 * - `notice` is a line that the form shows under its title, or null.
 * - `pending` is true while the save runs. Save shows a spinner and ignores presses.
 * - `serverMessage` is the server's reason for rejecting the last save, or null.
 * - `storedRange` is the time range that the form starts with, or null. The range is an edited
 *   note's stored range or the range in a link from the waveform viewer. The form shows and sends
 *   the range until the person changes the nights, the date precision, From, or To.
 * - `onSubmitStart` runs at the start of each submit, before the checks.
 * - `onCancel` runs when the person presses Cancel.
 * - With `fields: "all"`, `onSubmit` receives the note's fields after they pass validation.
 *   With `fields: "body"`, for a finding note, every field but Body is disabled and `onSubmit`
 *   receives the body alone.
 */
type NoteFormProps = {
  title: string;
  initial: NoteFormValues;
  notice: string | null;
  pending: boolean;
  serverMessage: React.ReactNode;
  storedRange: InstantRange | null;
  onSubmitStart: () => void;
  onCancel: () => void;
} & (
  | { fields: "all"; onSubmit: (input: AddNote) => void }
  | { fields: "body"; onSubmit: (input: Pick<AddNote, "body">) => void }
);

/**
 * Returns the line under First night, which shows the night's two dates, or the month or year that
 * the note is dated to.
 */
function snapToPrecision(night: Temporal.PlainDate, precision: DatePrecision): string {
  switch (precision) {
    case DatePrecision.Day:
      return formatNightLabel(night);

    case DatePrecision.Month:
      return `Dated to ${night.toLocaleString(navigator.language, { month: "long", year: "numeric" })}`;

    case DatePrecision.Year:
      return `Dated to ${String(night.year)}`;
  }
}

/**
 * Renders the note form under a "← Notes" link and the page title. On submit, `toNoteInput` checks
 * the values. Each invalid field shows its message, and focus moves to the first one. The form
 * hides the time range for a note dated to the month or year.
 */
export function NoteForm(props: NoteFormProps): React.JSX.Element {
  const { title, initial, notice, pending, serverMessage, onSubmitStart, onCancel } = props;
  const bodyOnly = props.fields === "body";
  const zone = useHomeZone();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submits, setSubmits] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const { firstNight, datePrecision } = values;
  const set = (changed: Partial<NoteFormValues>): void => {
    setValues((current) => ({ ...current, ...changed }));
  };

  const kept =
    props.storedRange !== null && hasSameTiming(values, initial) ? props.storedRange : null;
  const placed = placeTimes(values, zone, kept);

  const submit = <T,>(checked: InputReady<T> | InputInvalid, save: (input: T) => void): void => {
    if (checked.kind === "invalid") {
      setErrors(checked.errors);
      setSubmits((count) => count + 1);

      return;
    }

    save(checked.input);
    setErrors({});
  };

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
      {notice === null ? null : <p className={styles.hint}>{notice}</p>}
      {bodyOnly ? (
        <p className={styles.hint}>
          A finding&apos;s nights and category come from its query, so only the body can change.
        </p>
      ) : null}
      <Form
        ref={form}
        aria-label="Note"
        className={`react-aria-Form ${styles.form}`}
        validationBehavior="aria"
        validationErrors={errors}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmitStart();

          if (props.fields === "body") {
            submit(toBodyInput(values.body), props.onSubmit);
          } else {
            submit(toNoteInput(values, zone, kept), props.onSubmit);
          }
        }}
      >
        <div className={styles.pair}>
          <DatePicker
            name="firstNight"
            isDisabled={bodyOnly}
            label="First night"
            value={firstNight === null ? null : toCalendarDate(firstNight)}
            onChange={(date) => {
              set({ firstNight: date === null ? null : fromCalendarDate(date) });
            }}
            {...(firstNight === null
              ? {}
              : { description: snapToPrecision(firstNight, datePrecision) })}
          />
          <DatePicker
            name="lastNight"
            isDisabled={bodyOnly}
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
            isDisabled={bodyOnly}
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
            isDisabled={bodyOnly}
            label="Category"
            placeholder="Choose a category"
            value={values.category}
            onChange={(key) => {
              const { options } = AddNote.shape.category;

              set({ category: typeof key === "string" && isOneOf(options, key) ? key : null });
            }}
          >
            {(bodyOnly ? valuesOf(NoteCategory) : AddNote.shape.category.options).map(
              (category) => (
                <SelectItem key={category} id={category}>
                  {category}
                </SelectItem>
              ),
            )}
          </Select>
        </div>
        {datePrecision === DatePrecision.Day ? (
          <fieldset className={styles.times}>
            <legend className={styles.legend}>Time range (optional)</legend>
            <div className={styles.timePair}>
              {(["from", "to"] as const).map((field) => {
                const time = values[field];
                const at = placed[field];

                return (
                  <TimeField
                    key={field}
                    name={field === "from" ? "startsAt" : "endsAt"}
                    isDisabled={bodyOnly}
                    label={field === "from" ? "From" : "To"}
                    granularity="second"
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
          rows={8}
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
