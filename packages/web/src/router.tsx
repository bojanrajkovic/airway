import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  notFound,
  Outlet,
  redirect,
  type Router,
  type RouterHistory,
  useRouteContext,
} from "@tanstack/react-router";
import { canonicalJson } from "@airway/contract/query/canonical";
import { z } from "zod";
import { httpStatus } from "./api/errors.ts";
import type { Api } from "./api/trpc.ts";
import { parseSearch, readExploreQuery, stringifySearch } from "./explore/search.ts";
import { AppShell } from "./layout/AppShell.tsx";
import { RouteError } from "./layout/RouteError.tsx";
import { RouteNotFound } from "./layout/RouteNotFound.tsx";
import { defaultRange, parseTrendsParams, TrendsSearch } from "./trends/params.ts";
import { trendsQueries } from "./trends/queries.ts";
import { TrendsPage } from "./trends/TrendsPage.tsx";
import { EmptyState } from "./ui/EmptyState.tsx";
import { Pending } from "./ui/Pending.tsx";

// A navigation fetches app.status again once the cached copy is a minute old.
const STATUS_STALE_MS = 60_000;

/** Resolves to the API client that every route can read with `useRouteContext`. */
export type RouterContext = { api: Api };

const rootRoute = createRootRouteWithContext<RouterContext>()({
  // Every route reads `status` from its context. Child routes run after this resolves. When a
  // later navigation can't refresh the status, the route keeps the copy it has.
  beforeLoad: async ({ context: { api } }) => {
    const options = api.trpc.app.status.queryOptions();
    const cached = api.queryClient.getQueryData(options.queryKey);

    if (cached === undefined) {
      return { status: await api.queryClient.query(options) };
    }

    return {
      status: await api.queryClient
        .query({ ...options, staleTime: STATUS_STALE_MS, retry: false })
        .catch(() => cached),
    };
  },
  // The router's defaults show the pending component after 1 s, then keep it for at least 0.5 s.
  // The first load would stay blank for that second. `Pending` waits 0.5 s before it renders its
  // text, so a fast load shows the header and then the page.
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: () => (
    <AppShell status={null}>
      <Pending />
    </AppShell>
  ),
  errorComponent: (props: ErrorComponentProps) => (
    <AppShell status={null}>
      <RouteError {...props} />
    </AppShell>
  ),
  component: function Root() {
    const { status } = useRouteContext({ from: "__root__" });

    return (
      <AppShell status={status}>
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
  beforeLoad: ({ params }) =>
    parseTrendsParams(params).match(
      (range) => ({ range }),
      (): never => {
        // oxlint-disable-next-line typescript/only-throw-error -- the router catches this object
        throw notFound();
      },
    ),
  loaderDeps: ({ search }) => ({ events: search.events }),
  // The six calls start together, so the client sends them in one request. The page appears once
  // all of them have returned.
  loader: async ({ context: { api, range }, deps }): Promise<void> => {
    const queries = trendsQueries(api.trpc, range, deps.events);

    await Promise.all([
      api.queryClient.query(queries.lastNight),
      api.queryClient.query(queries.summary),
      api.queryClient.query(queries.nights),
      api.queryClient.query(queries.settingsChanges),
      api.queryClient.query(queries.notes),
      api.queryClient.query(queries.heatmap),
    ]);
  },
  component: TrendsPage,
});

// The explorer's routes load their components on first visit, so other pages don't download the
// query builder.
const exploreRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "explore",
  validateSearch: z.object({ q: z.string().optional() }),
  // Redirect a valid spec in another form to its canonical `q`, so each spec has one URL.
  beforeLoad: ({ search }) => {
    const query = readExploreQuery(search.q);

    if (query.kind === "spec" && canonicalJson(query.spec) !== search.q) {
      redirect({
        to: "/explore",
        search: { q: canonicalJson(query.spec) },
        replace: true,
        throw: true,
      });
    }

    return { query };
  },
}).lazy(async () => (await import("./routes/explore.lazy.tsx")).ExploreRoute);

const exploreSqlRoute = createRoute({ getParentRoute: () => rootRoute, path: "explore/sql" }).lazy(
  async () => (await import("./routes/explore.lazy.tsx")).ExploreSqlRoute,
);

// The loader resolves the short code with `links.resolve`. It throws `notFound()` when the server
// rejects the code as invalid (400) or can't find it (404).
const sharedQueryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "s/$code",
  loader: async ({ context: { api }, params: { code } }) =>
    await api.queryClient
      .query(api.trpc.links.resolve.queryOptions({ code }))
      .catch((error: unknown) => {
        const status = httpStatus(error);

        if (status === 400 || status === 404) {
          // oxlint-disable-next-line typescript/only-throw-error -- the router catches this object
          throw notFound();
        }

        throw error;
      }),
}).lazy(async () => (await import("./routes/explore.lazy.tsx")).SharedQueryRoute);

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
    parseSearch,
    stringifySearch,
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
