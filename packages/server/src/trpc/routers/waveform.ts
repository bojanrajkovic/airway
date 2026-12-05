import { WaveformNight } from "@airway/contract/api/waveform";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { WaveformError } from "../../waveform/waveform-service.ts";
import { toTRPC } from "../errors.ts";
import { procedure, router } from "../init.ts";
import { runCode } from "./codes.ts";

const runError = runCode("INTERNAL_SERVER_ERROR");

const code = (error: WaveformError): TRPC_ERROR_CODE_KEY =>
  error.kind === "not_found" ? "NOT_FOUND" : runError(error);

export const waveformRouter = router({
  /** Returns a night's sessions, recorded time ranges, and events. */
  night: procedure
    .input(WaveformNight)
    .query(
      async ({ ctx, input }) =>
        await toTRPC(ctx.services.waveform[ctx.author.channel].night(input, ctx.signal), code),
    ),
});
