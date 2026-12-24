import { NoteId } from "@airway/contract/notes/inputs";
import { formatAuthorLabel } from "@airway/contract/author";
import { defineTool } from "../tool.ts";

const input = NoteId.extend({
  id: NoteId.shape.id.describe("The note's id, from list_notes, add_note, or save_finding."),
});

const DESCRIPTION = `Returns one note with its full body. Call it before update_note, which needs the \`updated_at\` that this tool returns. To change the body, start from the \`body\` that this tool returns, because list_notes cuts long bodies.

\`body\` is the note's full body, in Markdown. \`updated_at\` is the time of the last edit, or null when nobody has edited the note. The other fields match the columns of list_notes. \`link\` opens the note in airway.

Example: {"id":12}`;

export const getNote = defineTool(
  { name: "get_note", title: "Get a note", description: DESCRIPTION, input, access: "read" },
  async ({ id }, { services }) => {
    const outcome = await services.notes.get(id);
    // Reports a deleted note as not found, because `list_notes` leaves out deleted notes too.
    if (outcome.kind === "not_found" || outcome.note.deletedAt !== null) {
      return {
        kind: "not_found",
        message: "No note has that id. Call list_notes to find the note's id.",
      };
    }

    const { note } = outcome;

    // Returns the full body even when the result is longer than `AGENT_CHARACTER_LIMIT`. If this
    // tool cut the body, an agent that rewrote it would delete the rest.
    return JSON.stringify({
      id,
      first_night: note.firstNight,
      last_night: note.lastNight,
      date_precision: note.datePrecision,
      starts_at: note.startsAt,
      ends_at: note.endsAt,
      category: note.category,
      author: formatAuthorLabel({
        email: note.authorEmail,
        name: note.authorName,
        channel: note.authorChannel,
      }),
      updated_at: note.updatedAt,
      body: note.body,
      link: services.notes.buildLink(id),
    });
  },
);
