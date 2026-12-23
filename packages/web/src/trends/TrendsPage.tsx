import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { createTrendsQueries } from "./queries.ts";
import { TrendsView } from "./TrendsView.tsx";

const route = getRouteApi("/trends/$step/$from/$to");

/**
 * Renders the trends page for the route's range and event type. The route's loader has already
 * fetched the six results, so each query returns its cached data on the first render. A query
 * fetches again when the window regains focus and its data is over a minute old. When that fetch
 * fails, the page keeps the data it has. Picking another event type sets the `?events=` param.
 */
export function TrendsPage(): React.JSX.Element {
  const { api, range } = route.useRouteContext();
  const { events } = route.useSearch();
  const navigate = route.useNavigate();
  const queries = createTrendsQueries(api.trpc, range, events);

  const lastNight = useSuspenseQuery(queries.lastNight).data;
  const summary = useSuspenseQuery(queries.summary).data;
  const nights = useSuspenseQuery(queries.nights).data;
  const settingsChanges = useSuspenseQuery(queries.settingsChanges).data;
  const notes = useSuspenseQuery(queries.notes).data;
  const heatmap = useSuspenseQuery(queries.heatmap).data;

  return (
    <TrendsView
      lastNight={lastNight}
      summary={summary}
      settingsChanges={settingsChanges}
      notes={notes}
      heatmap={heatmap}
      importedNights={nights.buckets
        .filter((bucket) => bucket.summarizedNights > 0)
        .map((bucket) => bucket.start)}
      events={events}
      onEventsChange={(next) => {
        void navigate({ search: { events: next } });
      }}
    />
  );
}
