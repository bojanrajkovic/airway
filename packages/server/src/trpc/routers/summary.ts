import { NightRange, SummaryRange } from "@airway/contract/api/summary";
import { procedure, router } from "../init.ts";
import { resultOf } from "./codes.ts";

export const summaryRouter = router({
  /** Returns a bucket of figures for every night, week, or month of a range. */
  range: procedure
    .input(SummaryRange)
    .query(async ({ ctx, input }) =>
      resultOf(await ctx.services.summary.summarizeRange(input, ctx.signal)),
    ),
  /** Returns whether last night's data has arrived, and the night's values once it has. */
  lastNight: procedure.query(async ({ ctx }) =>
    resultOf(await ctx.services.summary.getLastNight(ctx.signal)),
  ),
  /** Lists the machine settings that changed on the nights of a range. */
  settingsChanges: procedure
    .input(NightRange)
    .query(async ({ ctx, input }) =>
      resultOf(await ctx.services.summary.listSettingsChanges(input, ctx.signal)),
    ),
});
