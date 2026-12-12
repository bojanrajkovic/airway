import type { WaveformRange } from "@airway/contract/api/waveform";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { sameRange, type TimeRange } from "./extent.ts";
import { settleWindow } from "./moveWindow.ts";
import type { waveformQueries } from "./queries.ts";

// The hook sends requests at least this many milliseconds apart. Drawing new signals takes about
// twice as long as moving the time axes, so a response for every frame would slow a zoom or a
// pan.
const REQUEST_GAP_MS = 100;

type WindowQueries = Pick<ReturnType<typeof waveformQueries>, "window">;

/**
 * Fetches the signals for `shown`, the window that the waveform viewer shows, with one bucket for
 * each pixel of `width`. `extent` is the night's extent. `shown` changes on every event of a zoom
 * or a pan, so the hook limits how often it sends requests:
 *
 * - The first request is for `shown` on the first render.
 * - The hook sends the next request when the response to the previous request has arrived and
 *   100 ms have passed since the hook sent that request. That request is for the window that the
 *   viewer shows at that time, and the hook skips the windows in between.
 * - Each request is for `shown` as `settleWindow` rounds it. The page writes the same rounded
 *   window to the address when a gesture ends, so that window is already loaded.
 *
 * Returns the query for the last requested window. While that window loads, the query keeps the
 * previous window's data.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- tRPC infers the query's result type
export function useWindowQuery(
  queries: WindowQueries,
  shown: WaveformRange,
  extent: TimeRange,
  width: number | null,
) {
  const next: WaveformRange = { night: shown.night, ...settleWindow(shown, extent) };
  const [requested, setRequested] = useState(next);
  // `rested` is the requested window once 100 ms have passed since the hook requested it.
  const [rested, setRested] = useState<WaveformRange | null>(null);
  const query = useQuery(queries.window(requested, width));
  const moved = !(requested.night.equals(next.night) && sameRange(requested, next));

  if (moved && !query.isFetching && rested === requested) {
    setRequested(next);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setRested(requested);
    }, REQUEST_GAP_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [requested]);

  return query;
}
