import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useElementWidth } from "../lib/useElementWidth.ts";
import { nightExtent } from "./extent.ts";
import { waveformQueries } from "./queries.ts";
import { useLiveWindow } from "./useLiveWindow.ts";
import { useWindowQuery } from "./useWindowQuery.ts";
import { WaveformView } from "./WaveformView.tsx";

const route = getRouteApi("/waveform/$night/$from/$to");

/**
 * Renders the waveform viewer for the route's night and stretch. The route's loader has already
 * fetched the night's overview, so the query returns cached data on the first render. The loader
 * has also redirected to a stretch inside the night, so `range` is already clamped.
 *
 * The viewer shows the window that `useLiveWindow` returns. That window changes on every event of
 * a zoom or a pan. `useWindowQuery` fetches that window's signals with one bucket for each pixel
 * of the page's width, because the lanes fill that width. It waits for each response before it
 * sends the next request, so new signals arrive while the reader is still zooming or panning. For
 * a night without sessions or recordings, the page skips the request.
 *
 * When the window settles, the page replaces the stretch in the address without adding a history
 * entry, so the Back button leaves the viewer.
 */
export function WaveformPage(): React.JSX.Element {
  const { api, range } = route.useRouteContext();
  const navigate = route.useNavigate();
  const queries = waveformQueries(api.trpc);
  const overview = useSuspenseQuery(queries.night(range.night)).data;
  const extent = nightExtent(overview);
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
  const windowQuery = useWindowQuery(
    queries,
    { night: range.night, ...shown },
    extent ?? range,
    extent === null ? null : width,
  );

  return (
    <div ref={page}>
      <WaveformView
        onMove={move}
        onRetry={() => void windowQuery.refetch()}
        overview={overview}
        range={shown}
        windowQuery={windowQuery}
      />
    </div>
  );
}
