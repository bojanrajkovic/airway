import { WaveformNight } from "@airway/contract/api/waveform";
import { TRPCError } from "@trpc/server";
import { procedure, router } from "../init.ts";
import { resultOf } from "./codes.ts";

export const waveformRouter = router({
  /** Returns a night's sessions, recorded time ranges, and events. */
  night: procedure.input(WaveformNight).query(async ({ ctx, input }) => {
    const outcome = await ctx.services.waveform.getNight(input, ctx.signal);
    if (outcome.kind === "not_found") {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return resultOf(outcome);
  }),
});
