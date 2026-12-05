import { createLazyRoute } from "@tanstack/react-router";
import { UnreadableQuery } from "../explore/UnreadableQuery.tsx";

/** Renders /explore, and adds the unreadable-link panel when `readExploreQuery` can't read `?q=`. */
export const ExploreRoute = createLazyRoute("/explore")({
  component: function Explore() {
    const { query } = ExploreRoute.useRouteContext();

    return (
      <>
        <h1>Explore</h1>
        {query.kind === "unreadable" ? (
          <UnreadableQuery issues={query.issues} raw={query.raw} />
        ) : null}
      </>
    );
  },
});

/** Renders /explore/sql. */
export const ExploreSqlRoute = createLazyRoute("/explore/sql")({
  component: () => <h1>Explore</h1>,
});

/** Renders /s/$code, a saved query's short link. */
export const SharedQueryRoute = createLazyRoute("/s/$code")({
  component: () => <h1>Explore</h1>,
});
