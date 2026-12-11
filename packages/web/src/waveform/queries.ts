import { MAX_WAVEFORM_BUCKETS, type WaveformRange } from "@airway/contract/api/waveform";
import { keepPreviousData, skipToken } from "@tanstack/react-query";
import { httpStatus } from "../api/errors.ts";
import type { Api } from "../api/trpc.ts";

// The page fetches a result again once its cached copy is a minute old.
const STALE = { staleTime: 60_000 };
// tRPC responds with this status for `PRECONDITION_FAILED`, which `waveform.window` returns when a
// recording file's size differs from its size at import.
const PRECONDITION_FAILED = 412;

/**
 * Returns query options for the waveform viewer. The route's loader and `WaveformPage` both call
 * `waveformQueries`, so they share cache keys.
 *
 * - `night(night)` fetches the night's sessions, recordings, and events.
 * - `window(range, width)` fetches the signals of `range` with one bucket for each pixel of
 *   `width`, up to `MAX_WAVEFORM_BUCKETS`. It skips the request while `width` is null. While a new
 *   window loads, the query keeps the previous window's data. The query cancels a request when
 *   the stretch or the width changes, or when the reader leaves the page.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers each query's options type
export function waveformQueries(trpc: Api["trpc"]) {
  return {
    night: (night: Temporal.PlainDate) => trpc.waveform.night.queryOptions({ night }, STALE),
    window: ({ night, from, to }: WaveformRange, width: number | null) =>
      trpc.waveform.window.queryOptions(
        width === null
          ? skipToken
          : { night, from, to, buckets: Math.min(Math.max(width, 1), MAX_WAVEFORM_BUCKETS) },
        { ...STALE, placeholderData: keepPreviousData, trpc: { abortOnUnmount: true } },
      ),
  };
}

/**
 * Returns the message for a failed `waveform.window` request. For a `PRECONDITION_FAILED` error,
 * it returns a fixed sentence about the changed recording file. For any other failure, it returns
 * the error's message.
 */
export function windowErrorText(error: unknown): string {
  if (httpStatus(error) === PRECONDITION_FAILED) {
    return "A recording file changed after airway imported it. The next import reads it again.";
  }

  return error instanceof Error ? error.message : String(error);
}
