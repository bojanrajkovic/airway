import { getHttpStatus } from "../api/errors.ts";
import type { Api } from "../api/trpc.ts";

// The page fetches a result again once its cached copy is a minute old.
const STALE = { staleTime: 60_000 };
// `/recordings` responds with this status when a recording file's size differs from its size at
// import.
const PRECONDITION_FAILED = 412;

/**
 * Returns query options for the waveform viewer. The route's loader and the page both call
 * `createWaveformQueries`, so they share cache keys. `night(night)` fetches the night's sessions,
 * recordings, and events.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers each query's options type
export function createWaveformQueries(trpc: Api["trpc"]) {
  return {
    night: (night: Temporal.PlainDate) => trpc.waveform.night.queryOptions({ night }, STALE),
  };
}

/**
 * Returns the message for a night's recordings that failed to load. For a 412 response, it
 * returns a fixed sentence about the changed recording file. For any other failure, it returns
 * the error's message.
 */
export function formatSignalsErrorText(error: unknown): string {
  if (getHttpStatus(error) === PRECONDITION_FAILED) {
    return "A recording file changed after airway imported it. The next import reads it again.";
  }

  return error instanceof Error ? error.message : String(error);
}
