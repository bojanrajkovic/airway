import { NightInput, NightRange, SummaryRange } from "@airway/contract/api/summary";
import { procedure, router } from "../init.ts";
import { resultOf } from "./codes.ts";

export const summaryRouter = router({
  /** Returns a bucket of figures for every night, week, or month of a range. */
  range: procedure
    .input(SummaryRange)
    .query(async ({ ctx, input }) =>
      resultOf(await ctx.services.summary.summarizeRange(input, ctx.signal)),
    ),
  /** Returns one night's status, and its values when airway has them. `night` defaults to last night. */
  night: procedure
    .input(NightInput)
    .query(async ({ ctx, input }) =>
      resultOf(await ctx.services.summary.summarizeNight(input, ctx.signal)),
    ),
  /** Lists the machine settings that changed on the nights of a range. */
  settingsChanges: procedure
    .input(NightRange)
    .query(async ({ ctx, input }) =>
      resultOf(await ctx.services.summary.listSettingsChanges(input, ctx.signal)),
    ),
});
