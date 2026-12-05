import { WaveformNight, WaveformWindow } from "@airway/contract/api/waveform";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { WaveformError } from "../../waveform/waveform-service.ts";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { runCode } from "./codes.ts";

const runError = runCode("INTERNAL_SERVER_ERROR");

function code(error: WaveformError): TRPC_ERROR_CODE_KEY {
  switch (error.kind) {
    case "not_found":
      return "NOT_FOUND";
    // The viewer tells the reader that the file changed and that the next import will read it.
    case "file_changed":
      return "PRECONDITION_FAILED";
    case "unreadable":
      return "INTERNAL_SERVER_ERROR";
    case "sql_error":
    case "timeout":
    case "cancelled":
    case "unavailable":
      return runError(error);
  }
}

export const waveformRouter = router({
  /** Returns a night's sessions, recorded time ranges, and events. */
  night: procedure
    .input(WaveformNight)
    .query(
      async ({ ctx, input }) =>
        await toTRPC(ctx.services.waveform[ctx.author.channel].night(input, ctx.signal), code),
    ),
  /** Returns each signal's values over a window of one night, and the events that overlap it. */
  window: procedure
    .input(WaveformWindow)
    .query(
      async ({ ctx, input }) =>
        await toTRPC(ctx.services.waveform[ctx.author.channel].window(input, ctx.signal), code),
    ),
});
