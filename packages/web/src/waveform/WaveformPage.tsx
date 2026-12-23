import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useHomeZone } from "../lib/homeZone.tsx";
import { useElementWidth } from "../lib/useElementWidth.ts";
import { getNightExtent } from "./extent.ts";
import { createWaveformQueries } from "./queries.ts";
import { buildRecordingsQuery } from "./recordings.ts";
import { useLiveWindow } from "./useLiveWindow.ts";
import { WaveformView } from "./WaveformView.tsx";
import { buildWindowData } from "./window.ts";

const route = getRouteApi("/waveform/$night/$from/$to");

/**
 * Renders the waveform viewer for the route's night and stretch. Before the first render, the
 * route's loader has:
 *
 * - fetched the night's overview, so the query returns cached data
 * - redirected to a stretch inside the night, so `range` is already clamped
 * - started the request for the night's recording files
 *
 * The viewer shows the window that `useLiveWindow` returns. That window changes on every event of
 * a zoom or a pan. Once the night's recordings have loaded, `buildWindowData` builds each window's
 * signals from them, so the page draws a zoom or a pan without a request. The page calls
 * `buildWindowData` with one bucket per pixel of its width, because the lanes fill that width.
 *
 * When the window settles, the page replaces the stretch in the address without adding a history
 * entry, so the Back button leaves the viewer.
 */
export function WaveformPage(): React.JSX.Element {
  const { api, range } = route.useRouteContext();
  const navigate = route.useNavigate();
  const zone = useHomeZone();
  const overview = useSuspenseQuery(createWaveformQueries(api.trpc).night(range.night)).data;
  const recordings = useQuery(buildRecordingsQuery(api.fetch, range.night, zone));
  const extent = getNightExtent(overview);
  const [page, width] = useElementWidth<HTMLDivElement>();
  // The viewer renders the controls that call `move` only for a night with an extent, so the
  // `range` fallback is unused.
  const [shown, move] = useLiveWindow(range, extent ?? range, ({ from, to }) => {
    void navigate({
      to: "/waveform/$night/$from/$to",
      params: { night: range.night.toString(), from: from.toString(), to: to.toString() },
      replace: true,
      // The page stays where the reader scrolled it.
      resetScroll: false,
    });
  });
  const data =
    recordings.data === undefined || width === null
      ? undefined
      : buildWindowData(
          recordings.data,
          { ...shown, buckets: Math.max(width, 1) },
          overview.events,
        );

  return (
    <div ref={page}>
      <WaveformView
        // The key remounts `WaveformView` when the night changes, so another night starts without
        // a selection.
        key={range.night.toString()}
        onMove={move}
        onRetry={() => void recordings.refetch()}
        overview={overview}
        range={shown}
        settled={range}
        signals={{ data, error: recordings.error, isFetching: recordings.isFetching }}
      />
    </div>
  );
}
