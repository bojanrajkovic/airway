import { valuesOf } from "@airway/contract/enum";
import { CalculationOp, parseSpec, SortOrder } from "@airway/contract/query/spec";
import { DATASETS } from "@airway/contract/registry/datasets";
import { Comparison, Granularity, Membership, NullCheck } from "@airway/contract/registry/define";
import { z } from "zod";
import { toNamedTotals, toTable } from "../../query/agent-table.ts";
import { formatToolResult } from "../result.ts";
import { defineTool } from "../tool.ts";
import { toToolError } from "./run-sql.ts";

const column = z.string().describe("A name from describe_datasets.");
const calculationOp = z.enum(CalculationOp);

const OPERATORS = [...valuesOf(Comparison), ...valuesOf(Membership), ...valuesOf(NullCheck)];
const filter = z.strictObject({
  column,
  // A wrong value in an enum here would fail the whole union without naming the field. As plain text,
  // it reaches `parseSpec`, whose error names the field and lists the operators.
  op: z.string().describe(`One of ${OPERATORS.join(", ")}.`),
  value: z
    .union([z.number(), z.string(), z.boolean(), z.array(z.union([z.number(), z.string()]))])
    .optional()
    .describe("In display units. Use a list for in and not-in, and leave it out for exists."),
});
// The getters let the schema refer to itself.
const condition = z.union(
  [
    filter,
    z.strictObject({
      get and() {
        return z.array(condition);
      },
    }),
    z.strictObject({
      get or() {
        return z.array(condition);
      },
    }),
  ],
  { error: 'expected {"column", "op", "value"}, {"and": [...]}, or {"or": [...]}' },
);

/**
 * Describes a builder query to an agent with column names as plain strings. The full schema,
 * `querySpec`, lists every dataset's columns in every field and is about 20 times longer. The
 * handler checks the arguments with `parseSpec`, and `describe_datasets` lists the names.
 */
const input = z.strictObject({
  dataset: z.enum(DATASETS.map(({ name }) => name)),
  nights: z
    .union([
      z.strictObject({ last: z.int().min(1) }),
      z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
    ])
    .describe('The most recent n nights, or the nights from one date to another: {"last": 30}.'),
  calculations: z
    .array(z.strictObject({ op: calculationOp, column: column.optional() }))
    .optional()
    .describe("Defaults to COUNT, which takes no column."),
  where: condition
    .optional()
    .describe('A filter or a group: {"and": [filter, {"or": [filter, filter]}]}.'),
  breakdowns: z.array(column).optional().describe("Groups the rows by these columns."),
  orders: z
    .array(
      z.strictObject({
        op: calculationOp.optional(),
        column: column.optional(),
        order: z.enum(SortOrder).optional(),
      }),
    )
    .optional()
    .describe("Each names a calculation of this query by op and column, or a breakdown by column."),
  havings: z
    .array(
      z.strictObject({
        calculate_op: calculationOp,
        column: column.optional(),
        op: z.enum(Comparison),
        value: z.union([z.number(), z.string()]),
      }),
    )
    .optional()
    .describe("Keeps the groups whose calculation passes the comparison."),
  limit: z.int().min(1).optional().describe("The most groups to return. Defaults to 100."),
  granularity: z
    .enum([...valuesOf(Granularity), "auto"])
    .optional()
    .describe("The time step of each bucket. Leave it out for totals only."),
});

const DESCRIPTION = `Runs a builder query over one dataset and returns a table. Call describe_datasets first for the column names.

The query filters the rows of the chosen nights, groups them by the breakdowns, and runs each calculation in every group. Without a granularity, the result has one row per group. With a granularity, it has one row per group and time bucket, and "auto" picks a step that produces at most 300 buckets. \`totals\` has each calculation over every row that the nights and filters match, including the rows of groups that the havings and the limit leave out. SUM, AVG, and the percentiles (P50, P95, and so on) take a metric column.

\`where\` can contain at most 20 filters, and groups can nest at most 3 levels deep. Filter values and results are in display units, such as L/min for flow. A result has at most 200 rows. Give the person \`short_link\` with your answer; it opens the query in airway.

Examples:
- Events of each type in the last 30 nights: {"dataset":"events","nights":{"last":30},"breakdowns":["type"]}
- Median and 95th percentile leak per night for a month: {"dataset":"nights","nights":{"from":"2030-01-01","to":"2030-01-31"},"calculations":[{"op":"AVG","column":"leak_p50"},{"op":"AVG","column":"leak_p95"}],"granularity":"night"}
- Obstructive apneas that last at least 20 s or start between midnight and 4 a.m., by hour of the night: {"dataset":"events","nights":{"last":90},"where":{"and":[{"column":"type","op":"=","value":"obstructive_apnea"},{"or":[{"column":"duration","op":">=","value":20},{"column":"hour_of_night","op":"<","value":4}]}]},"breakdowns":["hour_of_night"],"orders":[{"column":"hour_of_night","order":"ascending"}]}`;

export const runQuery = defineTool(
  { name: "run_query", title: "Run a query", description: DESCRIPTION, input, access: "read" },
  async (args, { services, author, signal }) => {
    const parsed = parseSpec({ v: 2, ...args });
    if (parsed.kind === "rejected") {
      return {
        kind: "invalid_input",
        message: parsed.issues.map(({ path, message }) => `${path}: ${message}`).join("\n"),
      };
    }

    const outcome = await services.runs.runSpec(parsed.spec, author, signal);
    if (outcome.kind !== "ran") {
      return toToolError(outcome);
    }

    const { truncated, link, shortLink, ...result } = outcome.result;

    return formatToolResult({
      ...toTable({ ...result, truncated }),
      totals: toNamedTotals({ ...result, truncated }),
      truncated,
      ...(link === null ? {} : { link }),
      shortLink,
    });
  },
);
