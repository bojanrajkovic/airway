import { AGENT_ROW_LIMIT } from "@airway/contract/api/agent";
import { SAMPLE_METRICS, SummaryRange, SummaryStep } from "@airway/contract/api/summary";
import { LIMITS } from "@airway/contract/query/spec";
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";
import type { Imported } from "../../query/imported.ts";
import { NIGHTS_METRICS } from "../../trends/combine.ts";
import { toSummaryTable } from "../../trends/summary-table.ts";
import { toolResult } from "../result.ts";
import { defineTool, INTERNAL_ERROR, type ToolError } from "../tool.ts";
import { toToolError } from "./run-sql.ts";

const SAMPLE_NAMES = SAMPLE_METRICS.map(({ name }) => name);
// oai, cai, uai, and hi are the parts of ahi.
const DEFAULT_METRICS = [
  "usage",
  "ahi",
  "oai",
  "cai",
  "uai",
  "hi",
  "leak_p95",
  "mask_pressure_p95",
];

const input = z.strictObject({
  from: z.iso.date().describe("The first night, such as 2030-01-01."),
  to: z.iso.date().describe("The last night. The range includes it."),
  step: z.enum(SummaryStep).describe("Each row covers one night, week, or month."),
  metrics: z
    .array(z.enum([...NIGHTS_METRICS.map(({ name }) => name), ...SAMPLE_NAMES]))
    .min(1)
    .optional()
    .describe(`Defaults to ${DEFAULT_METRICS.join(", ")}.`),
});

const DESCRIPTION = `Summarizes a range of nights as one row per night, week, or month, the way airway's trends page does. Use it for how a number changed over time. The tool computes every figure from the machine's own nightly numbers.

A week or month combines its nights: a per-hour index such as ahi is averaged with each night weighted by its hours of use, a percentile such as leak_p95 is the median of the nightly values, a maximum is the highest night, and a duration or count is the mean over the summarized nights, so unused nights are left out. ahi is the sum of oai, cai, uai, and hi, within the rounding of each night's values. Weeks start on Monday.

\`start\` is the first night of the row's week or month. It's earlier than \`from\` when the range begins in the middle of a week or month.

Each row has three counts. \`nights\` is how many of the row's nights are in the range, \`used_nights\` is how many of those nights the machine was used, and \`summarized_nights\` is how many have detailed data and so contribute to the values. When \`summarized_nights\` is lower than \`used_nights\`, the difference is usually the days in derived.daily_usage (columns \`day\` and \`usage\`, in minutes) that have usage above zero and no row in derived.nights. A value is null when no night in the row has a value for that metric.

${SAMPLE_NAMES.join(", ")} are percentiles of every 2-second sample in the week or month, and need step week or month. Use leak_p95 for the typical night and a sample percentile for the whole week or month. Values are in display units. A range covers at most ${String(LIMITS.nights)} nights. A result has at most ${String(AGENT_ROW_LIMIT)} rows and drops the latest ones past that, so use week for a range over ${String(AGENT_ROW_LIMIT)} nights and month for one over ${String(AGENT_ROW_LIMIT * 7)}. Give the person \`link\` with your answer; it opens the same range in airway.

Example for the weeks of January: {"from":"2030-01-01","to":"2030-01-31","step":"week"}`;

type Checked = { range: SummaryRange; metrics: readonly string[] };

/**
 * Checks what the input schema can't: that the range is in order and at most `LIMITS.nights` long,
 * and that a sample percentile has step week or month.
 */
export function checkArgs({
  from,
  to,
  step,
  metrics = DEFAULT_METRICS,
}: z.infer<typeof input>): Result<Checked, ToolError> {
  const range = SummaryRange.safeParse({
    from: Temporal.PlainDate.from(from),
    to: Temporal.PlainDate.from(to),
    step,
  });
  const samples = metrics.filter((name) => SAMPLE_NAMES.includes(name));

  if (!range.success) {
    return err({
      kind: "invalid_input",
      message: range.error.issues.map(({ message }) => message).join("\n"),
    });
  }

  if (step === SummaryStep.Night && samples.length > 0) {
    return err({
      kind: "invalid_input",
      message: `${samples.join(", ")} need step week or month. For one night, the machine's own percentiles are leak_p50, leak_p95, mask_pressure_p50, and mask_pressure_p95.`,
    });
  }

  return ok({ range: range.data, metrics });
}

/** Returns `not_found` when none of the range's nights is between the first and last imported night. */
export function checkImported(
  { from, to }: SummaryRange,
  { nights }: Imported,
): Result<null, ToolError> {
  if (nights === null) {
    return err({ kind: "not_found", message: "No data has been imported yet." });
  }

  return Temporal.PlainDate.compare(to, nights.from) < 0 ||
    Temporal.PlainDate.compare(from, nights.to) > 0
    ? err({
        kind: "not_found",
        message: `No night from ${from.toString()} to ${to.toString()} has data. The imported nights run from ${nights.from.toString()} to ${nights.to.toString()}.`,
      })
    : ok(null);
}

export const summarizeNights = defineTool(
  {
    name: "summarize_nights",
    title: "Summarize nights",
    description: DESCRIPTION,
    input,
    access: "read",
  },
  (args, { services, author, signal }) =>
    checkArgs(args).asyncAndThen(({ range, metrics }) =>
      services.imported[author.channel]
        .read(signal)
        .mapErr(() => INTERNAL_ERROR)
        .andThen((imported) => checkImported(range, imported))
        .andThen(() => services.summary[author.channel].range(range, signal).mapErr(toToolError))
        .map((summary) =>
          toolResult({ ...toSummaryTable(summary, metrics), truncated: false, link: summary.link }),
        ),
    ),
);
