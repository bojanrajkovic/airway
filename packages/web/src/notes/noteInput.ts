import type { Note } from "@airway/contract/api/procedures";
import { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision, type NoteCategory } from "@airway/contract/notes/values";
import { err, ok, type Result } from "neverthrow";
import type { z } from "zod";
import { dayLabel, formatTime, formatWallTime } from "../lib/format.ts";
import { type InstantRange, placeTime, type RangeError, toInstantRange } from "./toInstantRange.ts";

/**
 * Resolves to the values in the note form. A field that the person hasn't filled in is null. For a
 * finding note, `category` is `finding`, which the person can't pick in the form.
 */
export type NoteFormValues = {
  firstNight: Temporal.PlainDate | null;
  lastNight: Temporal.PlainDate | null;
  datePrecision: DatePrecision;
  category: NoteCategory | null;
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

/** Returns the message for a time that the spring clock change skips. */
const skippedMessage = ({
  date,
  time,
  clocksFrom,
  clocksTo,
}: Extract<RangeError, { kind: "skipped_time" }>): string =>
  `${formatWallTime(time)} doesn't exist on ${dayLabel(date)}. The clocks go from ${formatWallTime(clocksFrom)} to ${formatWallTime(clocksTo)}.`;

/**
 * Resolves to the instants of From and To, with null for a field that has no time or a skipped
 * time.
 */
export type PlacedTimes = { from: Temporal.Instant | null; to: Temporal.Instant | null };

/**
 * Returns the instants that the form's From and To resolve to, for the line under each field. A
 * field without a time, or with a time that the clock change skips, resolves to null. When `kept`
 * isn't null, the function returns its instants unchanged.
 */
export function placedTimes(
  { firstNight, lastNight, from, to }: NoteFormValues,
  zone: string,
  kept: InstantRange | null,
): PlacedTimes {
  if (kept !== null) {
    return { from: kept.startsAt, to: kept.endsAt };
  }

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

const BodyOnly = AddNote.pick({ body: true });

/** Returns the message for an issue with the body. */
const bodyMessage = (issue: z.core.$ZodIssue): string =>
  // The body's length check is a refinement; every other issue means the body is empty.
  issue.code === "custom" ? `The body ${issue.message}.` : MESSAGES.emptyBody;

/** Returns the clock time of `instant` in `zone`. The form's From and To are clock times. */
export const clockTime = (instant: Temporal.Instant, zone: string): Temporal.PlainTime =>
  instant.toZonedDateTimeISO(zone).toPlainTime();

/** Returns the form's values for an edit of `note`, with its time range as clock times in `zone`. */
export function toFormValues(note: Note, zone: string): NoteFormValues {
  return {
    firstNight: note.firstNight,
    lastNight: note.lastNight,
    datePrecision: note.datePrecision,
    category: note.category,
    from: note.startsAt === null ? null : clockTime(note.startsAt, zone),
    to: note.endsAt === null ? null : clockTime(note.endsAt, zone),
    body: note.body,
  };
}

const same = <T extends { equals: (other: T) => boolean }>(a: T | null, b: T | null): boolean =>
  a === null || b === null ? a === b : a.equals(b);

/**
 * Returns true when `values` has the same nights, date precision, From, and To as `initial`.
 * While these fields are unchanged, the form sends the time range that it started with, because
 * From and To can't reproduce every range. An agent can store a range that starts after the first
 * night, and a link from the waveform viewer can contain a range in the repeated hour of a clock
 * change.
 */
export function sameTiming(values: NoteFormValues, initial: NoteFormValues): boolean {
  return (
    same(values.firstNight, initial.firstNight) &&
    same(values.lastNight, initial.lastNight) &&
    values.datePrecision === initial.datePrecision &&
    same(values.from, initial.from) &&
    same(values.to, initial.to)
  );
}

/**
 * Validates only the body, for a finding note's edit. Returns the body, or the body field's error
 * message.
 */
export function toBodyInput(body: string): Result<Pick<AddNote, "body">, FieldErrors> {
  const parsed = BodyOnly.safeParse({ body });

  return parsed.success
    ? ok(parsed.data)
    : err({ body: parsed.error.issues.map(bodyMessage)[0] ?? MESSAGES.emptyBody });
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
 * For a note dated to the month or year, it ignores From and To. When `kept` isn't null, the
 * function uses it in place of the range from From and To, and skips the From and To checks.
 */
export function toNoteInput(
  values: NoteFormValues,
  zone: string,
  kept: InstantRange | null,
): Result<AddNote, FieldErrors> {
  const { datePrecision, from, to } = values;
  const firstNight = values.firstNight === null ? null : truncate(values.firstNight, datePrecision);
  const lastNight = values.lastNight === null ? null : truncate(values.lastNight, datePrecision);
  const placed =
    kept === null
      ? placeRange({ firstNight, lastNight, datePrecision, from, to }, zone)
      : ok<TimeRange, FieldErrors>(kept);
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
      errors.body ??= bodyMessage(issue);
    }
  }

  return parsed.success && Object.keys(errors).length === 0 ? ok(parsed.data) : err(errors);
}

// JSON.stringify writes Temporal values as ISO strings, so equal values produce equal text.
const differs = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);

/**
 * Returns the fields of `input` whose values differ from `note`, for a `notes.update` patch. A
 * field that `input` leaves out is left out of the result.
 */
export function changedFields(note: Note, input: Partial<AddNote>): Partial<AddNote> {
  const { firstNight, lastNight, datePrecision, startsAt, endsAt, category, body } = input;

  return {
    ...(firstNight !== undefined && differs(firstNight, note.firstNight) ? { firstNight } : {}),
    ...(lastNight !== undefined && differs(lastNight, note.lastNight) ? { lastNight } : {}),
    ...(datePrecision !== undefined && differs(datePrecision, note.datePrecision)
      ? { datePrecision }
      : {}),
    ...(startsAt !== undefined && differs(startsAt, note.startsAt) ? { startsAt } : {}),
    ...(endsAt !== undefined && differs(endsAt, note.endsAt) ? { endsAt } : {}),
    ...(category !== undefined && differs(category, note.category) ? { category } : {}),
    ...(body !== undefined && differs(body, note.body) ? { body } : {}),
  };
}
