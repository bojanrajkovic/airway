import { createAgentInput } from "@airway/contract/api/agent";
import { InstantString, PlainDateString } from "@airway/contract/dates";
import { UpdateNote } from "@airway/contract/notes/inputs";
import { defineTool } from "../tool.ts";

const input = createAgentInput(UpdateNote, {
  id: UpdateNote.shape.id.describe("The note's id."),
  loadedUpdatedAt: InstantString.nullable().describe(
    "The updated_at that get_note returned, or null when get_note returned null.",
  ),
  firstNight: PlainDateString.optional().describe(
    "The new first night. Use the 1st for month precision and 1 January for year precision.",
  ),
  lastNight: PlainDateString.nullish().describe(
    "The new last night, or null to make the note cover a single night, month, or year.",
  ),
  startsAt: InstantString.nullish().describe(
    "The new start time, with a UTC offset, or null to remove the time range.",
  ),
  endsAt: InstantString.nullish().describe("The new end time. Send it together with starts_at."),
  body: UpdateNote.shape.body.describe("The new text, in Markdown. It replaces the full body."),
});

const DESCRIPTION = `Changes a note that a person or an agent wrote. Call it only when the person asks you to change that note. The edit is stored under the person's name and marked as made by an agent.

Call get_note first. Pass the \`updated_at\` that it returned as \`loaded_updated_at\`, and send only the fields to change. \`body\` replaces the full body, so start from the body that get_note returned and keep the parts that the person didn't ask you to change. The rules for nights and times are the same as in add_note. For a finding, you can change only the body.

If someone has edited the note since you called get_note, this tool returns an error and leaves the note unchanged. Call get_note again and apply the change to the new text.

The result has the note's \`id\`, its new \`updated_at\`, and a \`link\` that opens it in airway. Give the person the link.

Example: {"id":12,"loaded_updated_at":null,"body":"Switched to a nasal mask, size small."}`;

export const updateNote = defineTool(
  { name: "update_note", title: "Edit a note", description: DESCRIPTION, input, access: "edit" },
  async (args, { services, author }) => {
    const { id, loadedUpdatedAt, ...changes } = args;
    if (Object.keys(changes).length === 0) {
      return { kind: "invalid_input", message: "Send at least one field to change." };
    }

    const outcome = await services.notes.update({ id, loadedUpdatedAt, ...changes }, author);

    switch (outcome.kind) {
      case "saved":
        return JSON.stringify({
          id,
          updated_at: outcome.note.updatedAt,
          link: services.notes.buildLink(id),
        });

      case "invalid":
        return { kind: "invalid_input", message: outcome.message };

      case "not_found":
        return {
          kind: "not_found",
          message: "No note has that id. Call list_notes to find the note's id.",
        };

      case "conflict":
        return {
          kind: "conflict",
          message:
            "The note has changed since you called get_note. Call get_note again and apply the change to the new text.",
        };
    }
  },
);
