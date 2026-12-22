import { SaveFinding, ShortLink } from "@airway/contract/notes/inputs";
import { z } from "zod";
import type { FindingError } from "../../findings/findings-service.ts";
import { defineTool, INTERNAL_ERROR, type ToolError } from "../tool.ts";
import { toToolError } from "./run-sql.ts";

// The agent passes the `short_link` that run_query returned. `agentInput` would name the field
// `short_code`, so this input declares `short_link` and maps it to `shortCode` itself.
const input = z
  .strictObject({
    short_link: ShortLink.describe(
      "The short_link that run_query returned for the query, or the code at its end.",
    ),
    body: SaveFinding.shape.body.describe("What the query shows, in Markdown."),
  })
  .transform(({ short_link: shortCode, body }) => ({ shortCode, body }))
  .pipe(SaveFinding);

const DESCRIPTION = `Saves a builder query and what it shows as a finding, a note that stores the query and a snapshot of its rows. Call it only when the person asks you to save a finding. The finding is stored under the person's name and marked as added by an agent. The person can edit its text or delete it in airway.

Run the query with run_query first, and pass its \`short_link\`. Only a builder query can be saved, because airway runs the query again after a scoring change and compares the rows. A query over the last n nights is saved with those nights as fixed dates.

The result has the finding's \`id\`, a \`link\` that opens it in airway, its \`first_night\` and \`last_night\`, and the number of rows it stored as \`row_count\`. Give the person the link. When \`truncated\` is true, the stored rows were cut at the limits of a run_query result.

Example: {"short_link":"https://airway.example/s/0123456789","body":"Leak rose after the mask change on 12 January."}`;

/** Maps a `FindingError` to the `ToolError` that the tool returns. */
export function toFindingToolError(error: FindingError): ToolError {
  if (error.kind === "invalid") {
    return { kind: "invalid_input", message: error.message };
  }

  if (error.kind === "unavailable") {
    return INTERNAL_ERROR;
  }

  return error.kind === "not_found"
    ? {
        kind: "not_found",
        message:
          "No query has that short link. Run the query with run_query and pass its short_link.",
      }
    : toToolError(error);
}

export const saveFinding = defineTool(
  {
    name: "save_finding",
    title: "Save a finding",
    description: DESCRIPTION,
    input,
    access: "write",
  },
  (args, { services, author, signal }) =>
    services.findings
      .save(args, author, signal)
      .map(({ note, rowCount, truncated }) =>
        JSON.stringify({
          id: note.id,
          link: services.notes.link(note.id),
          first_night: note.firstNight.toString(),
          last_night: (note.lastNight ?? note.firstNight).toString(),
          row_count: rowCount,
          truncated,
        }),
      )
      .mapErr(toFindingToolError),
);
