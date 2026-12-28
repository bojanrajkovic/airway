import { AGENT_ROW_LIMIT, createAgentInput } from "@airway/contract/api/agent";
import { SAMPLE_METRICS, SummaryRange, SummaryStep } from "@airway/contract/api/summary";
import { PlainDateString } from "@airway/contract/dates";
import { LIMITS } from "@airway/contract/query/spec";
import { z } from "zod";
import type { Imported } from "../../query/imported-data-service.ts";
import { NIGHTS_METRICS } from "../../trends/combine.ts";
import { toSummaryTable } from "../../trends/summary-table.ts";
import { formatToolResult } from "../result.ts";
import { defineTool, INTERNAL_ERROR, type ToolError } from "../tool.ts";
import { toToolError } from "./run-sql.ts";

const SAMPLE_NAMES = SAMPLE_METRICS.map(({ name }) => name);
// oai, cai, uai, and hi are the parts of ahi.
const DEFAULT_METRICS = [
  "usage",
  "ahi",
  "adjusted_ahi",
  "oai",
  "cai",
  "uai",
  "hi",
  "leak_p95",
  "mask_pressure_p95",
];

// Only an agent picks the metrics. The trends page shows every one.
const SummaryRequest = SummaryRange.safeExtend({
  metrics: z
    .array(z.enum([...NIGHTS_METRICS.map(({ name }) => name), ...SAMPLE_NAMES]))
    .min(1)
    .optional(),
});

const input = createAgentInput(SummaryRequest, {
  from: PlainDateString.describe("The first night, such as 2030-01-01."),
  to: PlainDateString.describe("The last night. The range includes it."),
  step: SummaryRange.shape.step.describe("Each row covers one night, week, or month."),
  metrics: SummaryRequest.shape.metrics.describe(`Defaults to ${DEFAULT_METRICS.join(", ")}.`),
});

const DESCRIPTION = `Summarizes a range of nights as one row per night, week, or month, the way airway's trends page does. Use it for how a number changed over time. The AHI and its parts, the usage, and the nightly percentiles are the machine's own numbers. airway computes the adjusted figures, the session and event counts, and the sample percentiles.

A week or month combines its nights: a per-hour index such as ahi is averaged with each night weighted by its hours of use, a percentile such as leak_p95 is the median of the nightly values, a maximum is the highest night, and a duration or count is the mean over the summarized nights, so unused nights are left out. ahi is the sum of oai, cai, uai, and hi, within the rounding of each night's values. Weeks start on Monday.

adjusted_ahi is the machine's AHI without the events that airway excluded, such as apneas scored while the hose was off. Give the machine's ahi first, and label adjusted_ahi as "adjusted". When the two differ, list the night's adjustments from the adjustments dataset. A night has no adjusted_ahi or adjusted_usage when airway couldn't check the night's events, or when less than a minute of usage is left. In a week or month, the tool uses the machine's AHI and usage for that night.

\`start\` is the first night of the row's week or month. It's earlier than \`from\` when the range begins in the middle of a week or month.

Each row has four counts:

- \`nights\` is how many of the row's nights are in the range.
- \`used_nights\` is how many of those nights have any use.
- \`summarized_nights\` is how many of those nights have a row in derived.nights. The values come from these nights.
- \`detailed_nights\` is how many of the summarized nights have detail files.

The sample percentiles and the event counts, such as hypopneas, come only from the detailed nights. The other nights have only the machine's daily summary, so a value such as ahi can cover more nights than an event count in the same row. A value is null when no night in the row has a value for that metric.

${SAMPLE_NAMES.join(", ")} are percentiles of every 2-second sample in the week or month, and need step week or month. Use leak_p95 for the typical night and a sample percentile for the whole week or month. Values are in display units. A range covers at most ${String(LIMITS.nights)} nights. A result has at most ${String(AGENT_ROW_LIMIT)} rows and drops the latest ones past that, so use week for a range over ${String(AGENT_ROW_LIMIT)} nights and month for one over ${String(AGENT_ROW_LIMIT * 7)}. Give the person \`link\` with your answer; it opens the same range in airway.

Example for the weeks of January: {"from":"2030-01-01","to":"2030-01-31","step":"week"}`;

type Checked = { kind: "checked"; range: SummaryRange; metrics: readonly string[] };

/**
 * Checks that a sample percentile has step week or month. The input schema runs the contract's
 * checks, and this rule applies only to agents.
 */
function checkArgs({
  metrics = DEFAULT_METRICS,
  ...range
}: z.output<typeof SummaryRequest>): Checked | ToolError {
  const samples = metrics.filter((name) => SAMPLE_NAMES.includes(name));

  if (range.step === SummaryStep.Night && samples.length > 0) {
    return {
      kind: "invalid_input",
      message: `${samples.join(", ")} need step week or month. For one night, the machine's own percentiles are leak_p50, leak_p95, mask_pressure_p50, and mask_pressure_p95.`,
    };
  }

  return { kind: "checked", range, metrics };
}

/**
 * Returns `not_found` when no night has been imported, or when the range ends before the first
 * imported night or starts after the last. Returns undefined when the range overlaps the imported
 * nights.
 */
function checkImported({ from, to }: SummaryRange, { nights }: Imported): ToolError | undefined {
  if (nights === null) {
    return { kind: "not_found", message: "No data has been imported yet." };
  }

  return Temporal.PlainDate.compare(to, nights.from) < 0 ||
    Temporal.PlainDate.compare(from, nights.to) > 0
    ? {
        kind: "not_found",
        message: `No night from ${from.toString()} to ${to.toString()} has data. The imported nights run from ${nights.from.toString()} to ${nights.to.toString()}.`,
      }
    : undefined;
}

export const summarizeNights = defineTool(
  {
    name: "summarize_nights",
    title: "Summarize nights",
    description: DESCRIPTION,
    input,
    access: "read",
  },
  async (args, { services, signal }) => {
    const checked = checkArgs(args);
    if (checked.kind !== "checked") {
      return checked;
    }

    const { range, metrics } = checked;
    const imported = await services.imported.read(signal);
    if (imported.kind !== "ran") {
      return INTERNAL_ERROR;
    }

    const missing = checkImported(range, imported.result);
    if (missing !== undefined) {
      return missing;
    }

    const summary = await services.summary.summarizeRange(range, signal);
    if (summary.kind !== "ran") {
      return toToolError(summary);
    }

    return formatToolResult({
      ...toSummaryTable(summary.result, metrics),
      truncated: false,
      link: summary.result.link,
    });
  },
);
