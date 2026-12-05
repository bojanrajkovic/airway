import { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision } from "@airway/contract/notes/values";
import { err, ok, type Result } from "neverthrow";
import { dayLabel, formatTime } from "../lib/format.ts";
import { placeTime, type RangeError, toInstantRange } from "./toInstantRange.ts";

/** Resolves to a category that a person can pick for a note. */
export type WritableCategory = AddNote["category"];

/** Resolves to the values in the note form. A field that the person hasn't filled in is null. */
export type NoteFormValues = {
  firstNight: Temporal.PlainDate | null;
  lastNight: Temporal.PlainDate | null;
  datePrecision: DatePrecision;
  category: WritableCategory | null;
  from: Temporal.PlainTime | null;
  to: Temporal.PlainTime | null;
  body: string;
};

/** Resolves to an error message for each `AddNote` field that the form shows as invalid. */
export type FieldErrors = Partial<Record<keyof AddNote, string>>;

const MESSAGES = {
  firstNight: "Choose the first night.",
  lastNightBeforeFirst: "The last night can't be before the first night.",
  category: "Choose a category.",
  oneTime: "Enter both times, or leave both empty.",
  toBeforeFrom: "To must be after From.",
  emptyBody: "Write the note's body.",
} as const;

// A note dated to the month or year starts on the 1st of the month or on 1 January.
const truncate = (date: Temporal.PlainDate, precision: DatePrecision): Temporal.PlainDate =>
  precision === DatePrecision.Day
    ? date
    : date.with({ day: 1, ...(precision === DatePrecision.Year ? { month: 1 } : {}) });

// Shows seconds only when the time has them, such as 02:30 or 02:30:15.
const clock = (time: Temporal.PlainTime): string =>
  time.toString({ smallestUnit: time.second === 0 ? "minute" : "second" });

/** Returns the message for a time that the spring clock change skips. */
const skippedMessage = ({
  date,
  time,
  clocksFrom,
  clocksTo,
}: Extract<RangeError, { kind: "skipped_time" }>): string =>
  `${clock(time)} doesn't exist on ${dayLabel(date)}. The clocks go from ${clock(clocksFrom)} to ${clock(clocksTo)}.`;

/**
 * Resolves to the instants of From and To, with null for a field that has no time or a skipped
 * time.
 */
export type PlacedTimes = { from: Temporal.Instant | null; to: Temporal.Instant | null };

/**
 * Returns the instants that the form's From and To resolve to, for the line under each field. A
 * field without a time, or with a time that the clock change skips, resolves to null.
 */
export function placedTimes(
  { firstNight, lastNight, from, to }: NoteFormValues,
  zone: string,
): PlacedTimes {
  if (firstNight === null) {
    return { from: null, to: null };
  }

  const range =
    from === null || to === null
      ? null
      : toInstantRange({ firstNight, lastNight, from, to }, zone).unwrapOr(null);

  return {
    from: from === null ? null : placeTime(firstNight, from, zone).unwrapOr(null),
    to:
      range?.endsAt ??
      (to === null ? null : placeTime(lastNight ?? firstNight, to, zone).unwrapOr(null)),
  };
}

/**
 * Places From and To on the note's nights and returns the time range, or the error messages for
 * the From and To fields. Returns nulls when the note has no time range, as for a note dated to
 * the month or year. When the first night is empty, it returns nulls, because the first night's
 * field already shows a message.
 */
function placeRange(
  { firstNight, lastNight, datePrecision, from, to }: Omit<NoteFormValues, "category" | "body">,
  zone: string,
): Result<TimeRange, FieldErrors> {
  if (datePrecision !== DatePrecision.Day || (from === null && to === null)) {
    return ok({ startsAt: null, endsAt: null });
  }

  if (from === null) {
    return err({ startsAt: MESSAGES.oneTime });
  }

  if (to === null) {
    return err({ endsAt: MESSAGES.oneTime });
  }

  if (firstNight === null) {
    return ok({ startsAt: null, endsAt: null });
  }

  return toInstantRange({ firstNight, lastNight, from, to }, zone).mapErr((error): FieldErrors => {
    switch (error.kind) {
      case "to_before_from":
        return { endsAt: MESSAGES.toBeforeFrom };

      case "to_after_close":
        return {
          endsAt: `The night ends at ${formatTime(error.closes, zone)} on ${dayLabel(error.closes.toZonedDateTimeISO(zone).toPlainDate())}.`,
        };

      case "skipped_time":
        return { [error.field === "from" ? "startsAt" : "endsAt"]: skippedMessage(error) };
    }
  });
}

type TimeRange = { startsAt: Temporal.Instant | null; endsAt: Temporal.Instant | null };

/**
 * Turns the form's values into `notes.add` input, checked by the contract's `AddNote`, or returns
 * a message for each invalid field. It also runs the checks that `AddNote` leaves to the server:
 *
 * - The last night can't be before the first.
 * - From and To are both set or both empty.
 * - To is after From and no later than the end of the last night.
 *
 * For a note dated to the month or year, it ignores From and To.
 */
export function toNoteInput(values: NoteFormValues, zone: string): Result<AddNote, FieldErrors> {
  const { datePrecision, from, to } = values;
  const firstNight = values.firstNight === null ? null : truncate(values.firstNight, datePrecision);
  const lastNight = values.lastNight === null ? null : truncate(values.lastNight, datePrecision);
  const placed = placeRange({ firstNight, lastNight, datePrecision, from, to }, zone);
  const range = placed.unwrapOr<TimeRange>({ startsAt: null, endsAt: null });
  const errors: FieldErrors = placed.match(
    () => ({}),
    (found) => found,
  );

  if (
    firstNight !== null &&
    lastNight !== null &&
    Temporal.PlainDate.compare(lastNight, firstNight) < 0
  ) {
    errors.lastNight = MESSAGES.lastNightBeforeFirst;
  }

  const parsed = AddNote.safeParse({
    firstNight: firstNight ?? undefined,
    lastNight,
    datePrecision,
    ...range,
    category: values.category ?? undefined,
    body: values.body,
  });

  for (const issue of parsed.error?.issues ?? []) {
    const [field] = issue.path;

    if (field === "firstNight") {
      errors.firstNight ??= MESSAGES.firstNight;
    } else if (field === "category") {
      errors.category ??= MESSAGES.category;
    } else if (field === "body") {
      // The body's length check is a refinement; every other issue means the body is empty.
      errors.body ??= issue.code === "custom" ? `The body ${issue.message}.` : MESSAGES.emptyBody;
    }
  }

  return parsed.success && Object.keys(errors).length === 0 ? ok(parsed.data) : err(errors);
}
