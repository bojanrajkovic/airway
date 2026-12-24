import type { Note } from "@airway/contract/api/procedures";
import { Channel } from "@airway/contract/author";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import type { Api } from "../../src/api/trpc.ts";
import { createNotesQueries } from "../../src/notes/queries.ts";

type NoteFields = Pick<Note, "id" | "firstNight" | "category" | "body"> &
  Partial<Pick<Note, "lastNight" | "datePrecision">> & { author: "Sam" | "Alex"; agent?: true };

/** Returns a synthetic note, added by `author` on the web or by an agent for `author`. */
function syntheticNote({ author, agent, ...fields }: NoteFields): Note {
  return {
    lastNight: null,
    datePrecision: DatePrecision.Day,
    startsAt: null,
    endsAt: null,
    authorEmail: `${author.toLowerCase()}@example.com`,
    authorName: author,
    authorChannel: agent === true ? Channel.Mcp : Channel.Web,
    createdAt: fields.firstNight
      .toZonedDateTime({ timeZone: "UTC", plainTime: "15:00" })
      .toInstant(),
    updatedAt: null,
    updatedByEmail: null,
    updatedByName: null,
    updatedByChannel: null,
    deletedAt: null,
    ...fields,
  };
}

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);

/** Holds a synthetic illness note from Nov 12, 2026, by Alex, with two paragraphs. */
export const ILLNESS_NOTE = syntheticNote({
  id: 6,
  firstNight: date("2026-11-12"),
  category: NoteCategory.Illness,
  body: "Congested, humidifier up a step.\n\nRobin had a cold for about four nights.",
  author: "Alex",
});

/** Holds a synthetic finding note for the night of Dec 1, 2026, saved by an agent for Sam. */
export const FINDING_NOTE = syntheticNote({
  id: 7,
  firstNight: date("2026-12-01"),
  category: NoteCategory.Finding,
  body: "Hypopneas cluster between 03:00 and 05:00.",
  author: "Sam",
  agent: true,
});

/** Lists seven synthetic notes, one in each category, newest first, as `notes.list` returns them. */
export const NOTES: Note[] = [
  FINDING_NOTE,
  ILLNESS_NOTE,
  syntheticNote({
    id: 5,
    firstNight: date("2026-10-01"),
    datePrecision: DatePrecision.Month,
    category: NoteCategory.Equipment,
    body: "Switched to a smaller nasal mask (exact day unknown).",
    author: "Sam",
  }),
  syntheticNote({
    id: 4,
    firstNight: date("2026-09-14"),
    lastNight: date("2026-09-20"),
    category: NoteCategory.Other,
    body: "Travel week, different bedroom.",
    author: "Sam",
  }),
  syntheticNote({
    id: 3,
    firstNight: date("2026-08-03"),
    category: NoteCategory.Medication,
    body: "Started a nasal spray at bedtime.",
    author: "Alex",
    agent: true,
  }),
  syntheticNote({
    id: 2,
    firstNight: date("2026-06-09"),
    category: NoteCategory.Procedure,
    body: "Clinic visit, mask refitted.",
    author: "Sam",
  }),
  syntheticNote({
    id: 1,
    firstNight: date("2025-01-01"),
    datePrecision: DatePrecision.Year,
    category: NoteCategory.Study,
    body: "Sleep study, report on file (year only).",
    author: "Alex",
  }),
];

/**
 * Stores the `notes.list` result for `category` in `api`'s cache. The result holds the notes in
 * `NOTES` with that category, or all of them when `category` is undefined.
 */
export function preloadNotes(api: Api, category?: NoteCategory): void {
  api.queryClient.setQueryData(
    createNotesQueries(api.trpc).list(category).queryKey,
    NOTES.filter((note) => category === undefined || note.category === category),
  );
}
