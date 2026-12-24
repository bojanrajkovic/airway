import {
  AGENT_CHARACTER_LIMIT,
  AGENT_ROW_LIMIT,
  createAgentInput,
} from "@airway/contract/api/agent";
import type { Note } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { PlainDateString } from "@airway/contract/dates";
import { ListNotes } from "@airway/contract/notes/inputs";
import type { AgentTable } from "../../query/agent-table.ts";
import { formatToolResult } from "../result.ts";
import { defineTool } from "../tool.ts";

/** A longer body is cut to this many characters, so that one long note can't fill the result. */
export const BODY_LIMIT = 2000;

const input = createAgentInput(ListNotes, {
  from: PlainDateString.optional().describe("Leaves out the notes that end before this night."),
  to: PlainDateString.optional().describe("Leaves out the notes that start after this night."),
});

const DESCRIPTION = `Lists the notes that people and agents have written about the nights. A note records a procedure, a sleep study, a medication, an illness, an equipment change, a finding, or another remark. Call it before you explain a change in the numbers, because a note often records the cause.

Without arguments, it returns every note. \`from\` and \`to\` limit the result to the notes whose nights overlap that range. \`date_precision\` is day, month, or year. A note dated to a month or a year overlaps every night in that period. The rows are ordered by first night, newest first.

\`last_night\` is null for a note about one night, month, or year. \`starts_at\` and \`ends_at\` are set when the note records a time range within its nights. \`author\` is a person's first name, or "Agent for <name>" for a note that an agent added.

\`body\` is Markdown cut to ${BODY_LIMIT.toLocaleString("en")} characters, and \`body_length\` is the body's full length. Call get_note for the full body. The tool returns at most ${String(AGENT_ROW_LIMIT)} notes and ${AGENT_CHARACTER_LIMIT.toLocaleString("en")} characters, and drops the oldest notes beyond either limit. When \`truncated\` is true, narrow the range or choose a category.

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
        formatAuthorLabel({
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

export const listNotes = defineTool(
  { name: "list_notes", title: "List notes", description: DESCRIPTION, input, access: "read" },
  async (args, { services }) => {
    const notes = await services.notes.list(args);

    return formatToolResult({ ...toNotesTable(notes), truncated: false });
  },
);
