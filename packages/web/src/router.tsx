import type { AppStatus } from "@airway/contract/api/status";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  redirect,
  type Router,
  type RouterHistory,
  useRouteContext,
} from "@tanstack/react-router";
import { AppShell } from "./layout/AppShell.tsx";
import { RouteError } from "./layout/RouteError.tsx";
import { RouteNotFound } from "./layout/RouteNotFound.tsx";
import { defaultRange, parseTrendsParams, TrendsSearch } from "./trends/params.ts";
import { EmptyState } from "./ui/EmptyState.tsx";

/** Resolves to the values that every route can read with `useRouteContext`. */
export type RouterContext = {
  status: Pick<AppStatus, "displayName" | "deviceModel" | "timeZone" | "nights">;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: function Root() {
    const { status } = useRouteContext({ from: "__root__" });

    return (
      <AppShell
        deviceModel={status.deviceModel}
        displayName={status.displayName}
        timeZone={status.timeZone}
      >
        <Outlet />
      </AppShell>
    );
  },
});

// /trends is the home page.
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: (): void => {
    redirect({ to: "/trends", throw: true });
  },
});

// /trends redirects to the default range, or shows an empty state before the first import.
const trendsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "trends",
  beforeLoad: ({ context }): void => {
    if (context.status.nights !== null) {
      const { step, from, to } = defaultRange(context.status.nights.last);

      redirect({
        to: "/trends/$step/$from/$to",
        params: { step, from: from.toString(), to: to.toString() },
        throw: true,
      });
    }
  },
  component: () => (
    <EmptyState title="No nights yet">
      Trends appear after airway imports its first night.
    </EmptyState>
  ),
});

// The path matches `trendsLink` in the contract.
const trendsRangeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "trends/$step/$from/$to",
  validateSearch: TrendsSearch,
  beforeLoad: ({ params }): void => {
    parseTrendsParams(params).match(
      () => undefined,
      () => notFound({ throw: true }),
    );
  },
  component: () => <h1>Trends</h1>,
});

// The explorer's routes load their components on first visit, so other pages don't download the
// query builder.
const exploreRoute = createRoute({ getParentRoute: () => rootRoute, path: "explore" }).lazy(
  async () => (await import("./routes/explore.lazy.tsx")).ExploreRoute,
);

const exploreSqlRoute = createRoute({ getParentRoute: () => rootRoute, path: "explore/sql" }).lazy(
  async () => (await import("./routes/explore.lazy.tsx")).ExploreSqlRoute,
);

const sharedQueryRoute = createRoute({ getParentRoute: () => rootRoute, path: "s/$code" }).lazy(
  async () => (await import("./routes/explore.lazy.tsx")).SharedQueryRoute,
);

const waveformRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "waveform",
  component: () => <h1>Waveform</h1>,
});

const notesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "notes",
  component: () => <h1>Notes</h1>,
});

const newNoteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "notes/new",
  component: () => <h1>Add note</h1>,
});

const noteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "notes/$id",
  component: () => <h1>Note</h1>,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  trendsRoute,
  trendsRangeRoute,
  exploreRoute,
  exploreSqlRoute,
  sharedQueryRoute,
  waveformRoute,
  notesRoute,
  newNoteRoute,
  noteRoute,
]);

/**
 * Resolves to the options for `createAppRouter`. Tests pass a memory history, and the app leaves
 * `history` out to get the browser's.
 */
export type AppRouterOptions = { context: RouterContext; history?: RouterHistory };

/** Resolves to the router type for airway's route tree. */
export type AppRouter = Router<typeof routeTree>;

/** Creates a router with airway's route tree and the given context and history. */
export function createAppRouter({ context, history }: AppRouterOptions): AppRouter {
  return createRouter({
    routeTree,
    context,
    ...(history === undefined ? {} : { history }),
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: RouteNotFound,
  });
}

declare module "@tanstack/react-router" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- module augmentation merges into an interface
  interface Register {
    router: AppRouter;
  }
}
