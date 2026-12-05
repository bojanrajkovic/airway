import type { Note } from "@airway/contract/api/procedures";
import { DatePrecision } from "@airway/contract/notes/values";

const LOCALE = "en-US";

// `utc` and the formatters both use UTC, so the browser's time zone can't shift a date to another
// day.
const FORMATS: Record<DatePrecision, Intl.DateTimeFormat> = {
  [DatePrecision.Day]: new Intl.DateTimeFormat(LOCALE, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }),
  [DatePrecision.Month]: new Intl.DateTimeFormat(LOCALE, {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  }),
  [DatePrecision.Year]: new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", year: "numeric" }),
};

const utc = (date: Temporal.PlainDate): number => date.toZonedDateTime("UTC").epochMilliseconds;

/**
 * Formats a note's nights at the note's date precision, such as `Nov 12, 2026`,
 * `Sep 14 – 20, 2026`, `Oct 2026`, or `2025 – 2026`. In a range, the parts that both ends share
 * appear once.
 */
export function formatNoteDate({
  firstNight,
  lastNight,
  datePrecision,
}: Pick<Note, "firstNight" | "lastNight" | "datePrecision">): string {
  return FORMATS[datePrecision].formatRange(utc(firstNight), utc(lastNight ?? firstNight));
}
