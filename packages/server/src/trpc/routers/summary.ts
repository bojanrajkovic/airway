import { NightRange, SummaryRange } from "@airway/contract/api/summary";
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
  /** Returns whether last night's data has arrived, and the night's values once it has. */
  lastNight: procedure.query(
    async ({ ctx }) =>
      await toTRPC(ctx.services.summary[ctx.author.channel].lastNight(ctx.signal), code),
  ),
  /** Lists the machine settings that changed on the nights of a range. */
  settingsChanges: procedure
    .input(NightRange)
    .query(
      async ({ ctx, input }) =>
        await toTRPC(
          ctx.services.summary[ctx.author.channel].settingsChanges(input, ctx.signal),
          code,
        ),
    ),
});
