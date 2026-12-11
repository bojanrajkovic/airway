import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useElementWidth } from "../lib/useElementWidth.ts";
import { nightExtent } from "./extent.ts";
import { waveformQueries } from "./queries.ts";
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
 */
export function WaveformPage(): React.JSX.Element {
  const { api, range } = route.useRouteContext();
  const queries = waveformQueries(api.trpc);
  const overview = useSuspenseQuery(queries.night(range.night)).data;
  const [page, width] = useElementWidth<HTMLDivElement>();
  const windowQuery = useQuery(
    queries.window(range, nightExtent(overview) === null ? null : width),
  );

  return (
    <div ref={page}>
      <WaveformView
        onRetry={() => void windowQuery.refetch()}
        overview={overview}
        range={range}
        windowQuery={windowQuery}
      />
    </div>
  );
}
