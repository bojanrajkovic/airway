import { SqlStatement } from "@airway/contract/api/procedures";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { runCode } from "./codes.ts";

export const sqlRouter = router({
  /** Runs one read-only statement, records it in the history, and returns its short link. */
  run: procedure
    .input(SqlStatement)
    .mutation(
      async ({ ctx, input }) =>
        await toTRPC(
          ctx.services.runs.runSql(input.sql, ctx.author, ctx.signal),
          runCode("BAD_REQUEST"),
        ),
    ),
});
