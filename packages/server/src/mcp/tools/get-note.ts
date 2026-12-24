import { z } from "zod";
import { NoteId } from "@airway/contract/notes/inputs";
import { formatAuthorLabel } from "@airway/contract/author";
import { defineTool } from "../tool.ts";

const input = NoteId.extend({
  id: NoteId.shape.id.describe("The note's id, from list_notes, add_note, or save_finding."),
  version_id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "An earlier version's version_id, from list_note_versions. Omit it for the current note.",
    ),
});

const DESCRIPTION = `Returns one note with its full body. Call it before update_note, which needs the \`updated_at\` that this tool returns. To change the body, start from the \`body\` that this tool returns, because list_notes cuts long bodies.

\`body\` is the note's full body, in Markdown. \`updated_at\` is the time of the current note's last edit, or null when nobody has edited the note. With \`version_id\`, the note's other fields come from that earlier version. \`updated_at\` still comes from the current note, because update_note needs that value. The remaining fields match the columns of list_notes. \`link\` opens the note in airway.

Example: {"id":12}`;

export const getNote = defineTool(
  { name: "get_note", title: "Get a note", description: DESCRIPTION, input, access: "read" },
  async ({ id, version_id: versionId }, { services }) => {
    const outcome = await services.notes.listVersions(id);
    // Reports a deleted note as not found, because `list_notes` leaves out deleted notes too.
    if (outcome.kind === "not_found" || outcome.versions[0].note.deletedAt !== null) {
      return {
        kind: "not_found",
        message: "No note has that id. Call list_notes to find the note's id.",
      };
    }

    const [current] = outcome.versions;
    const version = outcome.versions.find((one) => one.versionId === (versionId ?? null));
    if (version === undefined) {
      return {
        kind: "not_found",
        message:
          "This note has no version with that version_id. Call list_note_versions to find the version_id.",
      };
    }

    const { note } = version;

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
      updated_at: current.note.updatedAt,
      body: note.body,
      link: services.notes.buildLink(id),
    });
  },
);
