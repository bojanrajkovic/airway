import { NoteId } from "@airway/contract/notes/inputs";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { FindingError } from "../../findings/findings-service.ts";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { runCode } from "./codes.ts";

// The server compiled the finding's SQL, so a statement that Postgres rejects is a server error.
const runError = runCode("INTERNAL_SERVER_ERROR");

const code = (error: FindingError): TRPC_ERROR_CODE_KEY => {
  if (error.kind === "invalid") {
    return "BAD_REQUEST";
  }

  if (error.kind === "unavailable") {
    return "SERVICE_UNAVAILABLE";
  }

  return error.kind === "not_found" ? "NOT_FOUND" : runError(error);
};

export const findingsRouter = router({
  /** Returns a finding's note, its short code, and its snapshots, newest version first. */
  get: procedure
    .input(NoteId)
    .query(async ({ ctx, input }) => await toTRPC(ctx.services.findings.get(input.id), code)),
  /** Runs the finding's query again and returns the result as a snapshot without storing it. */
  runNow: procedure
    .input(NoteId)
    .mutation(
      async ({ ctx, input }) =>
        await toTRPC(ctx.services.findings.runNow(input.id, ctx.signal), code),
    ),
});
