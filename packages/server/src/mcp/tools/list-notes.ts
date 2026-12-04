import { AGENT_CHARACTER_LIMIT, AGENT_ROW_LIMIT } from "@airway/contract/api/agent";
import type { Note } from "@airway/contract/api/procedures";
import { authorLabel } from "@airway/contract/author";
import { NoteCategory } from "@airway/contract/notes/values";
import { z } from "zod";
import type { NoteError } from "../../notes/notes-service.ts";
import type { AgentTable } from "../../query/agent-table.ts";
import { toolResult } from "../result.ts";
import { defineTool, INTERNAL_ERROR, type ToolError } from "../tool.ts";

/** A longer body is cut to this many characters, so that one long note can't fill the result. */
export const BODY_LIMIT = 2000;

const input = z.strictObject({
  from: z.iso.date().optional().describe("Leaves out the notes that end before this night."),
  to: z.iso.date().optional().describe("Leaves out the notes that start after this night."),
  category: z.enum(NoteCategory).optional(),
});

const DESCRIPTION = `Lists the notes that people and agents have written about the nights. A note records a procedure, a sleep study, a medication, an illness, an equipment change, a finding, or another remark. Call it before you explain a change in the numbers, because a note often records the cause.

Without arguments, it returns every note. \`from\` and \`to\` limit the result to the notes whose nights overlap that range. \`date_precision\` is day, month, or year. A note dated to a month or a year overlaps every night in that period. The rows are ordered by first night, newest first.

\`last_night\` is null for a note about one night, month, or year. \`starts_at\` and \`ends_at\` are set when the note records a time range within its nights. \`author\` is a person's first name, or "Agent for <name>" for a note that an agent added.

\`body\` is Markdown cut to ${BODY_LIMIT.toLocaleString("en")} characters, and \`body_length\` is the body's full length. The tool returns at most ${String(AGENT_ROW_LIMIT)} notes and ${AGENT_CHARACTER_LIMIT.toLocaleString("en")} characters, and drops the oldest notes beyond either limit. When \`truncated\` is true, narrow the range or choose a category.

Example for the notes of January: {"from":"2030-01-01","to":"2030-01-31"}`;

const COLUMNS = [
  "id",
  "first_night",
  "last_night",
  "date_precision",
  "starts_at",
  "ends_at",
  "category",
  "author",
  "body",
  "body_length",
];

/**
 * Returns the notes as a table for an agent. A body over `BODY_LIMIT` characters is cut and ends
 * with an ellipsis. It counts characters as Postgres does, so an emoji counts once.
 */
export function toNotesTable(notes: Note[]): AgentTable {
  return {
    columns: COLUMNS,
    rows: notes.map((note) => {
      const characters = Array.from(note.body);

      return [
        note.id,
        note.firstNight,
        note.lastNight,
        note.datePrecision,
        note.startsAt,
        note.endsAt,
        note.category,
        authorLabel({
          email: note.authorEmail,
          name: note.authorName,
          channel: note.authorChannel,
        }),
        characters.length > BODY_LIMIT ? `${characters.slice(0, BODY_LIMIT).join("")}…` : note.body,
        characters.length,
      ];
    }),
  };
}

/** Maps a `NoteError` to the `ToolError` that the tool returns. */
export function toNoteToolError(error: NoteError): ToolError {
  switch (error.kind) {
    case "invalid":
      return { kind: "invalid_input", message: error.message };

    case "not_found":
      return { kind: "not_found", message: "No note has that ID." };

    case "unavailable":
      return INTERNAL_ERROR;
  }
}

export const listNotes = defineTool(
  { name: "list_notes", title: "List notes", description: DESCRIPTION, input, access: "read" },
  ({ from, to, category }, { services }) =>
    services.notes
      .list({
        ...(from === undefined ? {} : { from: Temporal.PlainDate.from(from) }),
        ...(to === undefined ? {} : { to: Temporal.PlainDate.from(to) }),
        ...(category === undefined ? {} : { category }),
      })
      .map((notes) => toolResult({ ...toNotesTable(notes), truncated: false }))
      .mapErr(toNoteToolError),
);
