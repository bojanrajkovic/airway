import { AddNote } from "@airway/contract/notes/api";
import { DatePrecision } from "@airway/contract/notes/values";
import { z } from "zod";
import { defineTool } from "../tool.ts";
import { toNoteToolError } from "./list-notes.ts";

const time = z.iso.datetime({ offset: true });

const input = z.strictObject({
  first_night: z.iso
    .date()
    .describe(
      "The night the note is about, or the first night of a range. Use the 1st for month precision and 1 January for year precision.",
    ),
  last_night: z.iso
    .date()
    .optional()
    .describe(
      "The last night of a range. Omit it when the note covers a single night, month, or year.",
    ),
  date_precision: z
    .enum(DatePrecision)
    .optional()
    .describe("How precisely the date is known. The default is day."),
  starts_at: time
    .optional()
    .describe("When the event started, with a UTC offset, such as 2030-01-15T22:30:00-05:00."),
  ends_at: time.optional().describe("When the event ended. Send it together with starts_at."),
  category: AddNote.shape.category.describe("To record a finding, call save_finding."),
  body: AddNote.shape.body.describe("The note's text, in Markdown."),
});

const DESCRIPTION = `Adds a note about one or more nights, such as a procedure, a sleep study, a medication, an illness, or an equipment change. Call it only when the person asks you to record something. The note is stored under the person's name and marked as added by an agent. The person can edit or delete it in airway.

A note can cover one night or a range of nights. When the exact date isn't known, it can cover a month or a year. A night runs from noon to noon and is named for the date it starts on, so something that happened at 02:00 on 16 January belongs to the night of 15 January. Nights follow the CPAP's clock, which stays on winter time all year. Where clocks move forward for summer, a summer night runs from 13:00 to 13:00 local time. \`starts_at\` and \`ends_at\` are optional, need day precision, and must fall inside the note's nights.

The result has the note's \`id\` and a \`link\` that opens it in airway. Give the person the link.

Example: {"first_night":"2030-01-15","category":"equipment","body":"Switched to a nasal mask."}`;

export const addNote = defineTool(
  { name: "add_note", title: "Add a note", description: DESCRIPTION, input, access: "write" },
  (args, { services, author }) =>
    services.notes
      .add(
        {
          firstNight: Temporal.PlainDate.from(args.first_night),
          ...(args.last_night === undefined
            ? {}
            : { lastNight: Temporal.PlainDate.from(args.last_night) }),
          ...(args.date_precision === undefined ? {} : { datePrecision: args.date_precision }),
          ...(args.starts_at === undefined
            ? {}
            : { startsAt: Temporal.Instant.from(args.starts_at) }),
          ...(args.ends_at === undefined ? {} : { endsAt: Temporal.Instant.from(args.ends_at) }),
          category: args.category,
          body: args.body,
        },
        author,
      )
      .map(({ id }) => JSON.stringify({ id, link: services.notes.link(id) }))
      .mapErr(toNoteToolError),
);
