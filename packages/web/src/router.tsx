import type { Note } from "@airway/contract/api/procedures";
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
import { NoteCategory } from "@airway/contract/notes/values";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { z } from "zod";
import { getHttpStatus } from "./api/errors.ts";
import type { Api } from "./api/trpc.ts";
import { parseSearch, readExploreQuery, stringifySearch } from "./explore/search.ts";
import { AppShell } from "./layout/AppShell.tsx";
import { RouteError } from "./layout/RouteError.tsx";
import { RouteNotFound } from "./layout/RouteNotFound.tsx";
import { EditNoteSearch, NewNoteSearch, NotesSearch, parseNoteId } from "./notes/params.ts";
import { createNotesQueries } from "./notes/queries.ts";
import { PlainDateString } from "@airway/contract/dates";
import {
  buildTrendsTarget,
  getDefaultRange,
  getRangeAroundNight,
  parseTrendsParams,
  TrendsSearch,
} from "./trends/params.ts";
import { createTrendsQueries } from "./trends/queries.ts";
import { TrendsPage } from "./trends/TrendsPage.tsx";
import { EmptyState } from "./components/EmptyState.tsx";
import { Pending } from "./components/Pending.tsx";
import { clampRange, getNightExtent } from "./waveform/extent.ts";
import { parseWaveformParams } from "./waveform/params.ts";
import { createWaveformQueries } from "./waveform/queries.ts";
import { buildRecordingsQuery } from "./waveform/recordings.ts";
import { WaveformPage } from "./waveform/WaveformPage.tsx";

// A navigation fetches app.status again once the cached copy is a minute old, so a tab that stays
// open picks up the nights that a later import adds.
const STATUS_STALE_MS = 60_000;

/** Resolves to the API client that every route can read with `useRouteContext`. */
type RouterContext = { api: Api };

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
      const { step, from, to } = getDefaultRange(context.status.nights.last);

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

// Returns the parsed path params. Throws `notFound()` if parsing failed, so that the router
// shows the not-found panel.
function getParsedOrNotFound<T>(parsed: z.ZodSafeParseResult<T>): T {
  if (!parsed.success) {
    // oxlint-disable-next-line typescript/only-throw-error -- the router catches this object
    throw notFound();
  }

  return parsed.data;
}

// The path matches the one that the contract's `buildTrendsLink` returns.
const trendsRangeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "trends/$step/$from/$to",
  validateSearch: TrendsSearch,
  beforeLoad: ({ params }) => ({ range: getParsedOrNotFound(parseTrendsParams(params)) }),
  loaderDeps: ({ search }) => ({ events: search.events, night: search.night }),
  // The six calls start together, so the client sends them in one request. The page appears once
  // all of them have returned.
  loader: async ({ context: { api, range }, deps }): Promise<void> => {
    const queries = createTrendsQueries(api.trpc, {
      range,
      events: deps.events,
      night: deps.night === undefined ? null : Temporal.PlainDate.from(deps.night),
    });

    await Promise.all([
      api.queryClient.query(queries.night),
      api.queryClient.query(queries.summary),
      api.queryClient.query(queries.nights),
      api.queryClient.query(queries.settingsChanges),
      api.queryClient.query(queries.notes),
      api.queryClient.query(queries.heatmap),
    ]);
  },
  component: TrendsPage,
});

// The trends page masks its address as /night/<date> while it shows a picked night. This route runs
// when someone opens a copied address. It redirects to the trends page, with daily charts for the
// seven nights around the night.
const nightRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "night/$night",
  beforeLoad: ({ context: { status }, params }): void => {
    const night = getParsedOrNotFound(PlainDateString.safeParse(params.night));

    redirect({
      ...buildTrendsTarget({
        range: getRangeAroundNight(night, status.nights?.last ?? night),
        events: "all",
        night,
      }),
      replace: true,
      throw: true,
    });
  },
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

    if (query.kind === "spec" && toCanonicalJson(query.spec) !== search.q) {
      redirect({
        to: "/explore",
        search: { q: toCanonicalJson(query.spec) },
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
        const status = getHttpStatus(error);

        if (status === 400 || status === 404) {
          // oxlint-disable-next-line typescript/only-throw-error -- the router catches this object
          throw notFound();
        }

        throw error;
      }),
}).lazy(async () => (await import("./routes/explore.lazy.tsx")).SharedQueryRoute);

// The path matches the one that the contract's `buildWaveformLink` returns. The loader shows the
// not-found panel when `waveform.night` returns `NOT_FOUND`. When the stretch isn't inside the
// night's extent (`getNightExtent`) or isn't in whole seconds, the loader redirects to the stretch
// that `clampRange` returns, so the address always matches what the page shows. The loader starts
// the request for the night's recording files before it awaits the overview, so both load at the
// same time.
const waveformRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "waveform/$night/$from/$to",
  beforeLoad: ({ params }) => ({ range: getParsedOrNotFound(parseWaveformParams(params)) }),
  loader: async ({ cause, context: { api, range, status }, params }): Promise<void> => {
    const recordings = buildRecordingsQuery(api.fetch, range.night, status.timeZone);

    // When the viewer opens (cause "enter"), the loader fetches the files again, and the browser
    // revalidates its stored response. A zoom or a pan runs the loader again with the cause "stay",
    // and the loader then reuses the loaded files. The page reads the same query and shows its
    // error, so the loader ignores a failure here.
    void api.queryClient
      .query(cause === "enter" ? { ...recordings, staleTime: 0 } : recordings)
      .catch(() => undefined);

    const overview = await api.queryClient
      .query(createWaveformQueries(api.trpc).night(range.night))
      .catch((error: unknown) => {
        throw getHttpStatus(error) === 404 ? notFound() : error;
      });
    const extent = getNightExtent(overview);
    const shown = extent === null ? range : clampRange(range, extent);
    const [from, to] = [shown.from.toString(), shown.to.toString()];

    if (from !== params.from || to !== params.to) {
      redirect({
        to: "/waveform/$night/$from/$to",
        params: { night: params.night, from, to },
        replace: true,
        throw: true,
      });
    }
  },
  component: WaveformPage,
});

// /notes renders the list beside its child page. Its component loads on first visit, so other pages
// don't download the Markdown renderer.
const notesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "notes",
  validateSearch: NotesSearch,
  loaderDeps: ({ search }) => ({ category: search.category }),
  loader: async ({ context: { api }, deps }): Promise<void> => {
    await api.queryClient.query(createNotesQueries(api.trpc).list(deps.category));
  },
}).lazy(async () => (await import("./routes/notes.lazy.tsx")).NotesRoute);

const newNoteRoute = createRoute({
  getParentRoute: () => notesRoute,
  path: "new",
  validateSearch: NewNoteSearch,
}).lazy(async () => (await import("./routes/notes.lazy.tsx")).NewNoteRoute);

// Both note routes show the not-found panel when the ID isn't a positive integer or when
// `notes.get` returns `NOT_FOUND`.
type NoteIdContext = { noteId: number };

const getNoteIdContext = ({ params }: { params: { id: string } }): NoteIdContext => ({
  noteId: getParsedOrNotFound(parseNoteId(params.id)),
});

const loadNote = async (api: Api, noteId: number): Promise<Note> =>
  await api.queryClient.query(createNotesQueries(api.trpc).note(noteId)).catch((error: unknown) => {
    throw getHttpStatus(error) === 404 ? notFound() : error;
  });

// A finding's page also shows the finding's short code and snapshot, which `findings.get` returns.
const noteRoute = createRoute({
  getParentRoute: () => notesRoute,
  path: "$id",
  beforeLoad: getNoteIdContext,
  // Remounts the page when the note ID changes, which closes the previous note's history.
  remountDeps: ({ params }) => params,
  loader: async ({ context: { api, noteId } }): Promise<void> => {
    const note = await loadNote(api, noteId);

    if (note.category === NoteCategory.Finding) {
      await api.queryClient.query(createNotesQueries(api.trpc).finding(noteId));
    }
  },
}).lazy(async () => (await import("./routes/notes.lazy.tsx")).NoteRoute);

// The edit route shows the not-found panel for a deleted note, because a note must be restored
// before anyone edits it. The loader returns the note that the form starts with.
// That's the earlier version whose ID is `version`, or the current note when `version` is undefined.
const editNoteRoute = createRoute({
  getParentRoute: () => notesRoute,
  path: "$id/edit",
  validateSearch: EditNoteSearch,
  loaderDeps: ({ search }) => ({ version: search.version }),
  beforeLoad: getNoteIdContext,
  // Remounts the page when the note ID or the version changes, because the page and
  // the form copy the note into React state when they open.
  remountDeps: ({ params, search }) => ({ id: params.id, version: search.version }),
  loader: async ({ context: { api, noteId }, deps: { version } }): Promise<Note> => {
    const current = await loadNote(api, noteId);
    const source =
      version === undefined
        ? current
        : (await api.queryClient.query(createNotesQueries(api.trpc).versions(noteId))).find(
            ({ versionId }) => versionId === version,
          )?.note;

    if (current.deletedAt !== null || source === undefined) {
      // oxlint-disable-next-line typescript/only-throw-error -- the router catches this object
      throw notFound();
    }

    return source;
  },
}).lazy(async () => (await import("./routes/notes.lazy.tsx")).EditNoteRoute);

const routeTree = rootRoute.addChildren([
  indexRoute,
  trendsRoute,
  trendsRangeRoute,
  nightRoute,
  exploreRoute,
  exploreSqlRoute,
  sharedQueryRoute,
  waveformRoute,
  notesRoute.addChildren([newNoteRoute, noteRoute, editNoteRoute]),
]);

/**
 * Resolves to the options for `createAppRouter`. Tests pass a memory history, and the app leaves
 * `history` out to get the browser's.
 */
type AppRouterOptions = { context: RouterContext; history?: RouterHistory };

/** Resolves to the router type for airway's route tree. */
type AppRouter = Router<typeof routeTree>;

/** Creates a router with airway's route tree and the given context and history. */
export function createAppRouter({ context, history }: AppRouterOptions): AppRouter {
  return createRouter({
    routeTree,
    context,
    parseSearch,
    stringifySearch,
    // Leaves `:` unencoded in path params, so a waveform address shows a time as `08:12:00Z`
    // instead of `08%3A12%3A00Z`.
    pathParamsAllowedCharacters: [":"],
    // A link that keeps the current search params keeps only the ones that the next page reads.
    // A note's page reads `category`, so a link from /notes/new to a note drops the form's `night`,
    // `from`, and `to`.
    search: { strict: true },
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
