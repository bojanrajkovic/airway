import type { Api } from "../api/trpc.ts";

// The page fetches a result again once its cached copy is a minute old.
const STALE = { staleTime: 60_000 };

/**
 * Returns query options for the waveform viewer. `night(night)` fetches the night's sessions,
 * recordings, and events. The route's loader and `WaveformPage` both call `waveformQueries`, so
 * they share cache keys.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers each query's options type
export function waveformQueries(trpc: Api["trpc"]) {
  return {
    night: (night: Temporal.PlainDate) => trpc.waveform.night.queryOptions({ night }, STALE),
  };
}
