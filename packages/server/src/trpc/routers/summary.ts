import { SummaryRange } from "@airway/contract/api/summary";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { runCode } from "./codes.ts";

const code = runCode("INTERNAL_SERVER_ERROR");

export const summaryRouter = router({
  /** Returns a bucket of figures for every night, week, or month of a range. */
  range: procedure
    .input(SummaryRange)
    .query(
      async ({ ctx, input }) =>
        await toTRPC(ctx.services.summary[ctx.author.channel].range(input, ctx.signal), code),
    ),
});
