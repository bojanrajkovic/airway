import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { waveformQueries } from "./queries.ts";
import { WaveformView } from "./WaveformView.tsx";

const route = getRouteApi("/waveform/$night/$from/$to");

/**
 * Renders the waveform viewer for the route's night and stretch. The route's loader has already
 * fetched the night's overview, so the query returns cached data on the first render. The loader
 * has also redirected to a stretch inside the night, so `range` is already clamped.
 */
export function WaveformPage(): React.JSX.Element {
  const { api, range } = route.useRouteContext();
  const overview = useSuspenseQuery(waveformQueries(api.trpc).night(range.night)).data;

  return <WaveformView overview={overview} range={range} />;
}
