import { isOneOf, valuesOf } from "@airway/contract/enum";
import { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import { useEffect, useId, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { DatePicker } from "../components/DatePicker.tsx";
import { formatDayLabel, formatNightLabel, getZoneAbbreviation } from "../lib/format.ts";
import { useHomeZone } from "../lib/homeZone.tsx";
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
import type { InstantRange } from "./toInstantRange.ts";

const PRECISIONS: [DatePrecision, string][] = [
  [DatePrecision.Day, "Day"],
  [DatePrecision.Month, "Month"],
  [DatePrecision.Year, "Year"],
];

// The form sets aria-invalid on the control of each field with an error.
const FIRST_INVALID = '[aria-invalid="true"]';

/**
 * Resolves to the form's page title, its starting values, and its state.
 *
 * - `notice` is a line that the form shows under its title, or null.
 * - `pending` is true while the save runs. While it's true, the Save button shows a spinner and
 *   is disabled.
 * - `serverMessage` says why the last save failed, or is null.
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
 * Returns the Time range row's description. It includes the day and time zone of each set time,
 * because a time after midnight is on the next calendar day.
 */
function describeTimeRange(instants: (Temporal.Instant | null)[], zone: string): string {
  const days = instants
    .filter((at) => at !== null)
    .map((at) => {
      const day = formatDayLabel(at.toZonedDateTimeISO(zone).toPlainDate());

      return `${day}, ${getZoneAbbreviation(at, zone)}`;
    });

  return days.length === 0 ? "Optional." : `Optional. ${[...new Set(days)].join(" to ")}.`;
}

// Puts a row's label and description left of its control when the form is wide enough.
const ROW = "grid gap-2 @xl/field-group:grid-cols-[14rem_minmax(0,1fr)] @xl/field-group:gap-4";

// Puts a row's two controls side by side on screens at least `sm` wide.
const PAIR = "grid grid-cols-1 items-start gap-4 sm:grid-cols-2";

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
  const id = useId();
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
    <div className="flex max-w-3xl flex-col">
      <BackLink />
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>{title}</h1>
          </CardTitle>
          {notice === null ? null : <CardDescription>{notice}</CardDescription>}
          {bodyOnly ? (
            <CardDescription>
              A finding&apos;s nights and category come from its query, so only the body can change.
            </CardDescription>
          ) : null}
        </CardHeader>
        <form
          ref={form}
          aria-label="Note"
          className="flex flex-col gap-(--card-spacing)"
          noValidate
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
          <CardContent className="flex flex-col gap-6">
            {/* A disabled fieldset disables every button and input in it. */}
            <FieldSet className="min-w-0" disabled={bodyOnly}>
              <FieldLegend>When</FieldLegend>
              <FieldGroup>
                <Field aria-labelledby={`${id}-nights`} className={ROW}>
                  <FieldContent>
                    <FieldTitle id={`${id}-nights`}>Nights</FieldTitle>
                    <FieldDescription>One night, or a first and last night.</FieldDescription>
                  </FieldContent>
                  <div className={PAIR}>
                    <Field data-invalid={errors.firstNight !== undefined}>
                      <FieldLabel className="sr-only" htmlFor={`${id}-first`}>
                        First night
                      </FieldLabel>
                      <DatePicker
                        aria-invalid={errors.firstNight !== undefined}
                        id={`${id}-first`}
                        onChange={(date) => {
                          set({ firstNight: date });
                        }}
                        value={firstNight}
                      />
                      {firstNight === null ? null : (
                        <FieldDescription>
                          {snapToPrecision(firstNight, datePrecision)}
                        </FieldDescription>
                      )}
                      <FieldError>{errors.firstNight}</FieldError>
                    </Field>
                    <Field data-invalid={errors.lastNight !== undefined}>
                      <FieldLabel className="sr-only" htmlFor={`${id}-last`}>
                        Last night (optional)
                      </FieldLabel>
                      <DatePicker
                        aria-invalid={errors.lastNight !== undefined}
                        id={`${id}-last`}
                        onChange={(date) => {
                          set({ lastNight: date });
                        }}
                        placeholder="Last night (optional)"
                        value={values.lastNight}
                      />
                      <FieldError>{errors.lastNight}</FieldError>
                    </Field>
                  </div>
                </Field>
                <Field aria-labelledby={`${id}-precision`} className={ROW}>
                  <FieldContent>
                    <FieldTitle id={`${id}-precision`}>Date precision</FieldTitle>
                    <FieldDescription>How exact the date is.</FieldDescription>
                  </FieldContent>
                  <RadioGroup
                    aria-labelledby={`${id}-precision`}
                    className="flex gap-4"
                    disabled={bodyOnly}
                    onValueChange={(picked: unknown) => {
                      const precision =
                        typeof picked === "string" && isOneOf(valuesOf(DatePrecision), picked)
                          ? picked
                          : DatePrecision.Day;

                      // Only a note dated to the day can have a time range.
                      set(
                        precision === DatePrecision.Day
                          ? { datePrecision: precision }
                          : { datePrecision: precision, from: null, to: null },
                      );
                    }}
                    value={datePrecision}
                  >
                    {PRECISIONS.map(([precision, label]) => (
                      <label key={precision} className="flex items-center gap-2">
                        <RadioGroupItem value={precision} />
                        {label}
                      </label>
                    ))}
                  </RadioGroup>
                </Field>
                {datePrecision === DatePrecision.Day ? (
                  <Field aria-labelledby={`${id}-range`} className={ROW}>
                    <FieldContent>
                      <FieldTitle id={`${id}-range`}>Time range</FieldTitle>
                      <FieldDescription>
                        {describeTimeRange([placed.from, placed.to], zone)}
                      </FieldDescription>
                    </FieldContent>
                    {/* The two short time fields stay side by side on a phone. */}
                    <div className="grid grid-cols-2 items-start gap-4">
                      {(["from", "to"] as const).map((field) => {
                        const time = values[field];
                        const error = errors[field === "from" ? "startsAt" : "endsAt"];

                        return (
                          <Field key={field} data-invalid={error !== undefined}>
                            <FieldLabel className="sr-only" htmlFor={`${id}-${field}`}>
                              {field === "from" ? "From" : "To"}
                            </FieldLabel>
                            <Input
                              aria-invalid={error !== undefined}
                              id={`${id}-${field}`}
                              onChange={({ target }) => {
                                // The input's value is empty until every part of the time is set.
                                const changed =
                                  target.value === ""
                                    ? null
                                    : Temporal.PlainTime.from(target.value);

                                set(field === "from" ? { from: changed } : { to: changed });
                              }}
                              // A step of one second makes the input show seconds.
                              step={1}
                              type="time"
                              value={time?.toString({ smallestUnit: "second" }) ?? ""}
                            />
                            <FieldError>{error}</FieldError>
                          </Field>
                        );
                      })}
                    </div>
                  </Field>
                ) : null}
              </FieldGroup>
            </FieldSet>
            <FieldSeparator />
            <FieldSet className="min-w-0">
              <FieldLegend>What</FieldLegend>
              <FieldGroup>
                <Field className={ROW} data-invalid={errors.category !== undefined}>
                  <FieldContent>
                    <FieldLabel htmlFor={`${id}-category`}>Category</FieldLabel>
                    <FieldDescription>You can filter the notes page by category.</FieldDescription>
                  </FieldContent>
                  <div className="flex flex-col gap-2">
                    <Select
                      disabled={bodyOnly}
                      onValueChange={(picked) => {
                        const { options } = AddNote.shape.category;

                        set({
                          category: picked !== null && isOneOf(options, picked) ? picked : null,
                        });
                      }}
                      value={values.category}
                    >
                      <SelectTrigger
                        aria-invalid={errors.category !== undefined}
                        className="w-full"
                        id={`${id}-category`}
                      >
                        <SelectValue placeholder="Choose a category" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {(bodyOnly ? valuesOf(NoteCategory) : AddNote.shape.category.options).map(
                            (category) => (
                              <SelectItem key={category} value={category}>
                                {category}
                              </SelectItem>
                            ),
                          )}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FieldError>{errors.category}</FieldError>
                  </div>
                </Field>
                <Field className={ROW} data-invalid={errors.body !== undefined}>
                  <FieldContent>
                    <FieldLabel htmlFor={`${id}-body`}>Body</FieldLabel>
                    <FieldDescription>Markdown.</FieldDescription>
                  </FieldContent>
                  <div className="flex min-w-0 flex-col gap-2">
                    <Textarea
                      aria-invalid={errors.body !== undefined}
                      // shadcn's Textarea grows with its text, so this is the height of an empty body.
                      className="min-h-40"
                      id={`${id}-body`}
                      onChange={({ target }) => {
                        set({ body: target.value });
                      }}
                      placeholder="What happened on this night?"
                      value={values.body}
                    />
                    <FieldError>{errors.body}</FieldError>
                  </div>
                </Field>
              </FieldGroup>
            </FieldSet>
            {serverMessage === null ? null : (
              <Alert variant="destructive">
                {/* The alert's own description color is too faint on the page background. */}
                <AlertDescription className="text-destructive!">{serverMessage}</AlertDescription>
              </Alert>
            )}
          </CardContent>
          <CardFooter className="justify-end gap-2">
            <Button onClick={onCancel} type="button" variant="outline">
              Cancel
            </Button>
            {/* The button keeps keyboard focus while the note saves. */}
            <Button disabled={pending} focusableWhenDisabled type="submit">
              {pending ? <Spinner /> : null}
              Save note
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
