import { toCanonicalJson } from "@airway/contract/query/canonical";
import { createLazyRoute } from "@tanstack/react-router";
import { ExplorerPage } from "../explore/ExplorerPage.tsx";
import { SharedQueryPage } from "../explore/SharedQueryPage.tsx";
import { SqlView } from "../explore/SqlView.tsx";
import { UnreadableQuery } from "../explore/UnreadableQuery.tsx";

/** Renders /explore, or the unreadable-link panel when `readExploreQuery` can't read `?q=`. */
export const ExploreRoute = createLazyRoute("/explore")({
  component: function Explore() {
    const { query } = ExploreRoute.useRouteContext();

    return query.kind === "unreadable" ? (
      <>
        <h1 className="pb-4 text-xl font-semibold tracking-tight">Explore</h1>
        <UnreadableQuery issues={query.issues} raw={query.raw} />
      </>
    ) : (
      // The key changes with the query, so React remounts the page and resets the selection.
      <ExplorerPage
        key={query.kind === "spec" ? toCanonicalJson(query.spec) : ""}
        spec={query.kind === "spec" ? query.spec : null}
      />
    );
  },
});

/** Renders /explore/sql, the SQL view without a statement. */
export const ExploreSqlRoute = createLazyRoute("/explore/sql")({
  component: () => <SqlView statement={null} />,
});

/** Renders /s/$code, a saved query's short link. */
export const SharedQueryRoute = createLazyRoute("/s/$code")({ component: SharedQueryPage });
