import { NoteId } from "@airway/contract/notes/inputs";
import { TRPCError } from "@trpc/server";
import { procedure, router } from "../init.ts";
import { resultOf } from "./codes.ts";

export const findingsRouter = router({
  /** Returns a finding's note, its short code, and its snapshots, newest version first. */
  get: procedure.input(NoteId).query(async ({ ctx, input }) => {
    const outcome = await ctx.services.findings.get(input.id);
    if (outcome.kind === "not_found") {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return outcome.finding;
  }),
  /** Runs the finding's query again and returns the result as a snapshot without storing it. */
  runNow: procedure.input(NoteId).mutation(async ({ ctx, input }) => {
    const outcome = await ctx.services.findings.runNow(input.id, ctx.signal);

    if (outcome.kind === "invalid") {
      throw new TRPCError({ code: "BAD_REQUEST", message: outcome.message });
    }

    if (outcome.kind === "not_found") {
      throw new TRPCError({ code: "NOT_FOUND" });
    }

    return resultOf(outcome);
  }),
});
