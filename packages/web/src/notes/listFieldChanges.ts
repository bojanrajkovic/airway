import type { Note } from "@airway/contract/api/procedures";
import { formatTimeRange } from "../lib/format.ts";
import { formatNoteDate } from "./formatNoteDate.ts";

type FieldChange = { label: string; before: string; after: string };

const formatTimes = ({ startsAt, endsAt }: Note, zone: string): string =>
  startsAt === null || endsAt === null ? "None" : formatTimeRange(startsAt, endsAt, zone);

/**
 * Compares the nights, time range, and category of two versions of a note. Returns the fields that
 * differ, with their values formatted as text.
 */
export const listFieldChanges = (before: Note, after: Note, zone: string): FieldChange[] =>
  [
    { label: "Nights", before: formatNoteDate(before), after: formatNoteDate(after) },
    { label: "Time range", before: formatTimes(before, zone), after: formatTimes(after, zone) },
    { label: "Category", before: before.category, after: after.category },
  ].filter((change) => change.before !== change.after);
