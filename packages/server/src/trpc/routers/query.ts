import { BucketSelection } from "@airway/contract/api/procedures";
import { querySpec } from "@airway/contract/query/spec";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { resultOf, runCode } from "./codes.ts";

export const queryRouter = router({
  /** Runs a builder query, records it in the history, and returns the result with its links. */
  run: procedure
    .input(querySpec)
    .mutation(
      async ({ ctx, input }) =>
        await toTRPC(
          ctx.services.runs.runSpec(input, ctx.author, ctx.signal),
          runCode("INTERNAL_SERVER_ERROR"),
        ),
    ),
  /** Runs a builder query for a trends tile. Only `run` records history and returns links. */
  tile: procedure
    .input(querySpec)
    .query(async ({ ctx, input }) => resultOf(await ctx.services.query.run(input, ctx.signal))),
  /** Lists the rows behind a group or a bucket of a builder query. Only `run` records history. */
  rows: procedure
    .input(BucketSelection)
    .query(async ({ ctx, input }) => resultOf(await ctx.services.query.rows(input, ctx.signal))),
});
