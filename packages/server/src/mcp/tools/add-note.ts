import { createAgentInput } from "@airway/contract/api/agent";
import { InstantString, PlainDateString } from "@airway/contract/dates";
import { AddNote } from "@airway/contract/notes/inputs";
import { defineTool } from "../tool.ts";

const input = createAgentInput(AddNote, {
  firstNight: PlainDateString.describe(
    "The night the note is about, or the first night of a range. Use the 1st for month precision and 1 January for year precision.",
  ),
  lastNight: PlainDateString.optional().describe(
    "The last night of a range. Omit it when the note covers a single night, month, or year.",
  ),
  datePrecision: AddNote.shape.datePrecision.describe(
    "How precisely the date is known. The default is day.",
  ),
  startsAt: InstantString.optional().describe(
    "When the event started, with a UTC offset, such as 2030-01-15T22:30:00-05:00.",
  ),
  endsAt: InstantString.optional().describe(
    "When the event ended. Send it together with starts_at.",
  ),
  category: AddNote.shape.category.describe("To record a finding, call save_finding."),
  body: AddNote.shape.body.describe("The note's text, in Markdown."),
});

const DESCRIPTION = `Adds a note about one or more nights, such as a procedure, a sleep study, a medication, an illness, or an equipment change. Call it only when the person asks you to record something. The note is stored under the person's name and marked as added by an agent. To change a note, call update_note. The person can delete a note in airway, but an agent can't.

A note can cover one night or a range of nights. When the exact date isn't known, it can cover a month or a year. A night runs from noon to noon and is named for the date it starts on, so something that happened at 02:00 on 16 January belongs to the night of 15 January. Nights follow the CPAP's clock, which stays on winter time all year. Where clocks move forward for summer, a summer night runs from 13:00 to 13:00 local time. \`starts_at\` and \`ends_at\` are optional, need day precision, and must fall inside the note's nights.

The result has the note's \`id\` and a \`link\` that opens it in airway. Give the person the link.

Example: {"first_night":"2030-01-15","category":"equipment","body":"Switched to a nasal mask."}`;

export const addNote = defineTool(
  { name: "add_note", title: "Add a note", description: DESCRIPTION, input, access: "write" },
  async (args, { services, author }) => {
    const outcome = await services.notes.add(args, author);

    switch (outcome.kind) {
      case "saved": {
        const { id } = outcome.note;

        return JSON.stringify({ id, link: services.notes.buildLink(id) });
      }

      case "invalid":
        return { kind: "invalid_input", message: outcome.message };
    }
  },
);
