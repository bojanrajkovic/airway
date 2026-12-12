import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useElementWidth } from "../lib/useElementWidth.ts";
import { nightExtent } from "./extent.ts";
import { waveformQueries } from "./queries.ts";
import { useLiveWindow } from "./useLiveWindow.ts";
import { WaveformView } from "./WaveformView.tsx";

const route = getRouteApi("/waveform/$night/$from/$to");

/**
 * Renders the waveform viewer for the route's night and stretch. The route's loader has already
 * fetched the night's overview, so the query returns cached data on the first render. The loader
 * has also redirected to a stretch inside the night, so `range` is already clamped.
 *
 * The page fetches the stretch's window with one bucket for each pixel of the page's width,
 * because the lanes fill that width. It fetches the window again when the stretch or the width
 * changes. For a night without sessions or recordings, the page skips the request.
 *
 * While the reader zooms or pans, the viewer shows the window from `useLiveWindow` and draws the
 * signals already loaded. When the window settles, the page replaces the stretch in the address
 * without adding a history entry, so the Back button leaves the viewer. The page then fetches the
 * new stretch's window.
 */
export function WaveformPage(): React.JSX.Element {
  const { api, range } = route.useRouteContext();
  const navigate = route.useNavigate();
  const queries = waveformQueries(api.trpc);
  const overview = useSuspenseQuery(queries.night(range.night)).data;
  const extent = nightExtent(overview);
  const [page, width] = useElementWidth<HTMLDivElement>();
  const windowQuery = useQuery(queries.window(range, extent === null ? null : width));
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
