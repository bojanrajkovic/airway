import { AGENT_CHARACTER_LIMIT, AGENT_ROW_LIMIT } from "@airway/contract/api/agent";
import { formatAuthorLabel } from "@airway/contract/author";
import { NoteId } from "@airway/contract/notes/inputs";
import { formatToolResult } from "../result.ts";
import { defineTool } from "../tool.ts";
import { BODY_LIMIT, toNotesTable } from "./list-notes.ts";

const input = NoteId.extend({
  id: NoteId.shape.id.describe("The note's id, from list_notes."),
});

const DESCRIPTION = `Lists every version of one note, newest first. airway stores the version that each edit replaces. Call it when the person asks what a note said before, or who changed it.

The first row is the current note, and its \`version_id\` is null. \`saved_by\` is the person or agent who wrote that version, and \`saved_at\` is when they saved it. The other columns match list_notes. \`author\` is the person or agent who added the note, and \`body\` is cut to ${BODY_LIMIT.toLocaleString("en")} characters. The tool returns at most ${String(AGENT_ROW_LIMIT)} versions and ${AGENT_CHARACTER_LIMIT.toLocaleString("en")} characters, and drops the oldest versions beyond either limit.

To put an earlier version back, call get_note with its \`version_id\`, then call update_note with the fields that you want to put back. airway stores the replaced text as a version too.

Example: {"id":12}`;

export const listNoteVersions = defineTool(
  {
    name: "list_note_versions",
    title: "List a note's versions",
    description: DESCRIPTION,
    input,
    access: "read",
  },
  async ({ id }, { services }) => {
    const outcome = await services.notes.listVersions(id);
    // Reports a deleted note as not found, because `list_notes` leaves out deleted notes too.
    if (outcome.kind === "not_found" || outcome.versions[0].note.deletedAt !== null) {
      return {
        kind: "not_found",
        message: "No note has that id. Call list_notes to find the note's id.",
      };
    }

    const { versions } = outcome;
    const { columns, rows } = toNotesTable(versions.map(({ note }) => note));

    return formatToolResult({
      columns: ["version_id", "saved_by", "saved_at", ...columns],
      rows: versions.map(({ versionId, savedBy, savedAt }, index) => [
        versionId,
        formatAuthorLabel(savedBy),
        savedAt,
        ...(rows[index] ?? []),
      ]),
      truncated: false,
    });
  },
);
