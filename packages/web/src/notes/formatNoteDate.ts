import type { Note } from "@airway/contract/api/procedures";
import { DatePrecision } from "@airway/contract/notes/values";
import { type DateFields, formatDateRange } from "../lib/format.ts";

const FIELDS: Record<DatePrecision, DateFields> = {
  [DatePrecision.Day]: { month: "short", day: "numeric", year: "numeric" },
  [DatePrecision.Month]: { month: "short", year: "numeric" },
  [DatePrecision.Year]: { year: "numeric" },
};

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
  return formatDateRange(firstNight, lastNight ?? firstNight, FIELDS[datePrecision]);
}
