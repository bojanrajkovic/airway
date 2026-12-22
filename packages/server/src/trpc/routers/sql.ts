import { SqlStatement } from "@airway/contract/api/procedures";
import { procedure, router } from "../init.ts";
import { resultOf } from "./codes.ts";

export const sqlRouter = router({
  /** Runs one read-only statement, records it in the history, and returns its short link. */
  run: procedure
    .input(SqlStatement)
    .mutation(async ({ ctx, input }) =>
      resultOf(await ctx.services.runs.runSql(input.sql, ctx.author, ctx.signal), "BAD_REQUEST"),
    ),
});
