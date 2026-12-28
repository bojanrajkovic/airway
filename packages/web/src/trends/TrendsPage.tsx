import { useSuspenseQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { buildTrendsTarget, type TrendsState } from "./params.ts";
import { createTrendsQueries } from "./queries.ts";
import { TrendsView } from "./TrendsView.tsx";

const route = getRouteApi("/trends/$step/$from/$to");

/**
 * Renders the trends page for the route's range, event type, and night. The route's loader has
 * already fetched the six results, so each query returns its cached data on the first render. A
 * query fetches again when the window regains focus and its data is over a minute old. When that
 * fetch fails, the page keeps the data it has. Picking another event type sets the `?events=` param.
 */
export function TrendsPage(): React.JSX.Element {
  const { api, range, status } = route.useRouteContext();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const state: TrendsState = {
    range,
    events: search.events,
    night: search.night === undefined ? null : Temporal.PlainDate.from(search.night),
  };
  const queries = createTrendsQueries(api.trpc, state);

  const night = useSuspenseQuery(queries.night).data;
  const summary = useSuspenseQuery(queries.summary).data;
  const nights = useSuspenseQuery(queries.nights).data;
  const settingsChanges = useSuspenseQuery(queries.settingsChanges).data;
  const notes = useSuspenseQuery(queries.notes).data;
  const heatmap = useSuspenseQuery(queries.heatmap).data;

  return (
    <TrendsView
      api={api}
      state={state}
      imported={status.nights ?? { first: night.night, last: night.night }}
      night={night}
      summary={summary}
      settingsChanges={settingsChanges}
      notes={notes}
      heatmap={heatmap}
      importedNights={nights.buckets
        .filter((bucket) => bucket.detailedNights > 0)
        .map((bucket) => bucket.start)}
      onEventsChange={(events) => {
        void navigate(buildTrendsTarget({ ...state, events }));
      }}
    />
  );
}
