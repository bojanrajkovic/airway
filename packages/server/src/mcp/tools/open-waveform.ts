import type { WaveformRange } from "@airway/contract/api/waveform";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";
import type { NightError, Unrecorded } from "../../waveform/waveform-service.ts";
import { defineTool, type ToolError } from "../tool.ts";
import { toToolError } from "./run-sql.ts";

const input = z.strictObject({
  night: z.iso.date().describe("The night, such as 2030-01-12. It's the `night` of a result row."),
  from: z.iso
    .datetime({ offset: true })
    .describe("The start of the stretch to show, such as 2030-01-13T07:10:00Z."),
  to: z.iso.datetime({ offset: true }).describe("The end of the stretch. It's after `from`."),
});

const DESCRIPTION = `Returns a link that opens airway's waveform viewer at a stretch of one night. The viewer plots the recorded flow, pressure, leak, and flow limitation, and marks the events. Use it when the person should look at the breathing around an event or a stretch of a night, and give them the \`link\`.

The tool returns only the link. To read the numbers yourself, query the \`events\`, \`breaths\`, or \`samples\` dataset with run_query.

Pass the \`night\` and the timestamps of rows that a query returned. Ask for a few minutes around an event to show single breaths. The call fails when no recording overlaps the stretch. The error includes the times that the night's recordings cover.

Example for five minutes around an event at 07:12 UTC: {"night":"2030-01-12","from":"2030-01-13T07:10:00Z","to":"2030-01-13T07:15:00Z"}`;

/** Parses the arguments and checks that `from` is before `to`. The input schema can't check the order. */
export function checkArgs({
  night,
  from,
  to,
}: z.infer<typeof input>): Result<WaveformRange, ToolError> {
  const range = {
    night: Temporal.PlainDate.from(night),
    from: Temporal.Instant.from(from),
    to: Temporal.Instant.from(to),
  };

  return Temporal.Instant.compare(range.from, range.to) < 0
    ? ok(range)
    : err({ kind: "invalid_input", message: "`from` must be before `to`." });
}

/** Maps an error of `WaveformService.open` to the `ToolError` that the tool returns. */
export function toOpenToolError(
  { night, from, to }: WaveformRange,
  error: NightError | Unrecorded,
): ToolError {
  if (error.kind === "not_found") {
    return {
      kind: "not_found",
      message: `airway has no data for the night ${night.toString()}. describe_datasets lists the nights that have data.`,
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
  (args, { services, author, signal }) =>
    checkArgs(args).asyncAndThen((range) =>
      services.waveform[author.channel]
        .open(range, signal)
        .map((opened) => JSON.stringify(opened))
        .mapErr((error) => toOpenToolError(range, error)),
    ),
);
