import { createLazyRoute } from "@tanstack/react-router";

/** Renders /explore. */
export const ExploreRoute = createLazyRoute("/explore")({ component: () => <h1>Explore</h1> });

/** Renders /explore/sql. */
export const ExploreSqlRoute = createLazyRoute("/explore/sql")({
  component: () => <h1>Explore</h1>,
});

/** Renders /s/$code, a saved query's short link. */
export const SharedQueryRoute = createLazyRoute("/s/$code")({
  component: () => <h1>Explore</h1>,
});
