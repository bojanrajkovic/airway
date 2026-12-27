import { createAgentInput } from "@airway/contract/api/agent";
import { WaveformRange } from "@airway/contract/api/waveform";
import { InstantString, PlainDateString } from "@airway/contract/dates";
import type { NightError, Unrecorded } from "../../waveform/waveform-service.ts";
import { defineTool, type ToolError } from "../tool.ts";
import { toToolError } from "./run-sql.ts";

const input = createAgentInput(WaveformRange, {
  night: PlainDateString.describe(
    "The night, such as 2030-01-12. It's the `night` of a result row.",
  ),
  from: InstantString.describe("The start of the stretch to show, such as 2030-01-13T07:10:00Z."),
  to: InstantString.describe("The end of the stretch. It's after `from`."),
});

const DESCRIPTION = `Returns a link that opens airway's waveform viewer at a stretch of one night. The viewer plots the recorded flow, pressure, leak, and flow limitation, and marks the events. Use it when the person should look at the breathing around an event or a stretch of a night, and give them the \`link\`.

The tool returns only the link. To read the numbers yourself, query the \`events\`, \`breaths\`, or \`samples\` dataset with run_query.

Pass the \`night\` and the timestamps of rows that a query returned. Ask for a few minutes around an event to show single breaths. The call fails when no recording overlaps the stretch. The error includes the times that the night's recordings cover.

Example for five minutes around an event at 07:12 UTC: {"night":"2030-01-12","from":"2030-01-13T07:10:00Z","to":"2030-01-13T07:15:00Z"}`;

/** Maps an error of `WaveformService.open` to the `ToolError` that the tool returns. */
function toOpenToolError(
  { night, from, to }: WaveformRange,
  error: NightError | Unrecorded,
): ToolError {
  if (error.kind === "not_found") {
    return {
      kind: "not_found",
      message: `airway has no detail files for the night ${night.toString()}. In the nights dataset, \`has_details\` is true for the nights that the viewer can show.`,
    };
  }

  if (error.kind !== "unrecorded") {
    return toToolError(error);
  }

  return error.recorded === null
    ? { kind: "not_found", message: `The night ${night.toString()} has no recorded signals.` }
    : {
        kind: "invalid_input",
        message: `No recording overlaps ${from.toString()} to ${to.toString()}. The recordings of the night ${night.toString()} run from ${error.recorded.from.toString()} to ${error.recorded.to.toString()}, with gaps while the mask was off.`,
      };
}

export const openWaveform = defineTool(
  {
    name: "open_waveform",
    title: "Open the waveform viewer",
    description: DESCRIPTION,
    input,
    access: "read",
  },
  async (range, { services, signal }) => {
    const outcome = await services.waveform.open(range, signal);

    return outcome.kind === "opened"
      ? JSON.stringify({ link: outcome.link })
      : toOpenToolError(range, outcome);
  },
);
