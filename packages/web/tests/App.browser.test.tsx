import { Channel } from "@airway/contract/author";
import type { Note } from "@airway/contract/api/procedures";
import type { AppStatus } from "@airway/contract/api/status";
import { RuleSet } from "@airway/contract/profile";
import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import { EventType } from "@airway/contract/derived/values";
import type { UpdateNote } from "@airway/contract/notes/inputs";
import { NoteCategory } from "@airway/contract/notes/values";
import { transformer } from "@airway/contract/transformer";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { type Api, createApi } from "../src/api/trpc.ts";
import { RouteError } from "../src/layout/RouteError.tsx";
import { createNotesQueries } from "../src/notes/queries.ts";
import { createAppRouter } from "../src/router.tsx";
import "../src/styles/base.css";
import { responseError } from "./support/errors.ts";
import { heatmapResult } from "./support/heatmap.ts";
import { ILLNESS_NOTE, ILLNESS_VERSIONS, NOTES, preloadNotes } from "./support/notes.ts";
import { preloadTrends } from "./support/trends.ts";

const STATUS: AppStatus = {
  displayName: "Robin",
  age: { years: 9, months: 2 },
  ruleSet: RuleSet.Pediatric,
  deviceModel: "AirSense 10",
  timeZone: "America/New_York",
  nights: {
    first: Temporal.PlainDate.from("2030-01-05"),
    last: Temporal.PlainDate.from("2030-03-01"),
  },
  derivedVersion: 1,
};

// sonner stores toasts outside the page, so a toast from one test can appear in the next test and
// cover a button that the test clicks.
afterEach(() => {
  toast.dismiss();
});

/**
 * Returns an API client whose query cache already contains `status`, so the root route sends no
 * request.
 */
function apiWith(status: AppStatus): Api {
  const api = createApi(() => {
    throw new Error("The test preloads app.status, so it expected no request.");
  });
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), status);

  return api;
}

async function renderAt(path: string, api: Api = apiWith(STATUS)) {
  const router = createAppRouter({
    context: { api },
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  return {
    screen: await render(
      <QueryClientProvider client={api.queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
    router,
  };
}

/** Renders a router whose only route throws `error` from its loader. */
async function renderThrowing(error: unknown): ReturnType<typeof render> {
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    loader: () => {
      throw error;
    },
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory(),
    defaultErrorComponent: RouteError,
  });

  return await render(<RouterProvider router={router} />);
}

const JANUARY: SummaryRange = {
  step: SummaryStep.Week,
  from: Temporal.PlainDate.from("2030-01-01"),
  to: Temporal.PlainDate.from("2030-01-31"),
};

it("renders the shell and the tiles on a trends range, with Trends as the current page", async () => {
  const api = apiWith(STATUS);
  preloadTrends(api, JANUARY);
  const { screen } = await renderAt("/trends/week/2030-01-01/2030-01-31", api);

  await expect.element(screen.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "AHI by week", exact: false }))
    .toBeVisible();
  await expect.element(screen.getByText("Robin · AirSense 10")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Trends" }))
    .toHaveAttribute("aria-current", "page");
  await expect
    .element(screen.getByRole("link", { name: "Explore" }))
    .not.toHaveAttribute("aria-current");
});

it("redirects / to a weekly range over the 90 nights that end on the last imported night", async () => {
  const api = apiWith(STATUS);
  preloadTrends(api, {
    step: SummaryStep.Week,
    from: Temporal.PlainDate.from("2029-12-02"),
    to: Temporal.PlainDate.from("2030-03-01"),
  });
  const { screen, router } = await renderAt("/", api);

  await expect.element(screen.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  expect(router.state.location.pathname).toBe("/trends/week/2029-12-02/2030-03-01");
});

it("fetches only the heatmap when the reader picks another event type", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(
      Response.json([{ result: { data: transformer.serialize(heatmapResult(JANUARY, [])) } }]),
    );
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  preloadTrends(api, JANUARY);
  const { screen, router } = await renderAt("/trends/week/2030-01-01/2030-01-31", api);

  await screen.getByRole("combobox", { name: "Event type" }).click();
  await screen.getByRole("option", { name: "Hypopnea" }).click();

  await expect.poll(() => router.state.location.search).toEqual({ events: EventType.Hypopnea });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining("/trpc/query.tile?"),
    expect.anything(),
  );
});

const WEEK_AROUND: SummaryRange = {
  step: SummaryStep.Night,
  from: Temporal.PlainDate.from("2030-01-09"),
  to: Temporal.PlainDate.from("2030-01-15"),
};
const LAST_NIGHT = Temporal.PlainDate.from("2030-03-01");
type PickedNight = { night: Temporal.PlainDate; lastNight: Temporal.PlainDate };
const night = (iso: string): PickedNight => ({
  night: Temporal.PlainDate.from(iso),
  lastNight: LAST_NIGHT,
});

it("opens /night/$night with the seven nights around it, and keeps the charts when the reader goes to the previous night", async () => {
  const api = apiWith(STATUS);
  preloadTrends(api, WEEK_AROUND, night("2030-01-12"));
  preloadTrends(api, WEEK_AROUND, night("2030-01-11"));
  const { screen, router } = await renderAt("/night/2030-01-12", api);

  await expect.element(screen.getByText("Sat, Jan 12 → Sun, Jan 13")).toBeVisible();
  expect(router.state.location.pathname).toBe("/trends/night/2030-01-09/2030-01-15");
  expect(router.state.location.maskedLocation?.href).toBe("/night/2030-01-12");
  await expect
    .element(screen.getByRole("link", { name: "Previous night" }))
    .toHaveAttribute("href", "/night/2030-01-11");

  await screen.getByRole("link", { name: "Previous night" }).click();

  await expect.element(screen.getByText("Fri, Jan 11 → Sat, Jan 12")).toBeVisible();
  expect(router.state.location.pathname).toBe("/trends/night/2030-01-09/2030-01-15");
  expect(router.history.location.pathname).toBe("/night/2030-01-11");

  router.history.back();

  await expect.element(screen.getByText("Sat, Jan 12 → Sun, Jan 13")).toBeVisible();
});

it("changes the range when the picked night is outside it, and restores the range on Back", async () => {
  const api = apiWith(STATUS);
  const before = { ...WEEK_AROUND, from: WEEK_AROUND.from.subtract({ days: 4 }) };
  preloadTrends(api, WEEK_AROUND, night("2030-01-09"));
  preloadTrends(api, { ...before, to: Temporal.PlainDate.from("2030-01-11") }, night("2030-01-08"));
  const { screen, router } = await renderAt(
    "/trends/night/2030-01-09/2030-01-15?night=2030-01-09",
    api,
  );

  await screen.getByRole("link", { name: "Previous night" }).click();

  await expect
    .poll(() => router.state.location.pathname)
    .toBe("/trends/night/2030-01-05/2030-01-11");

  router.history.back();

  await expect
    .poll(() => router.state.location.pathname)
    .toBe("/trends/night/2030-01-09/2030-01-15");
});

it("keeps the picked night when the reader changes the step or the event type", async () => {
  const api = apiWith(STATUS);
  const byWeek = { ...WEEK_AROUND, step: SummaryStep.Week };
  preloadTrends(api, WEEK_AROUND, night("2030-01-12"));
  preloadTrends(api, byWeek, night("2030-01-12"));
  preloadTrends(api, byWeek, { ...night("2030-01-12"), events: EventType.Hypopnea });
  const { screen, router } = await renderAt("/night/2030-01-12", api);

  await screen.getByRole("link", { name: "Week", exact: true }).click();
  await expect
    .poll(() => router.state.location.pathname)
    .toBe("/trends/week/2030-01-09/2030-01-15");
  await screen.getByRole("combobox", { name: "Event type" }).click();
  await screen.getByRole("option", { name: "Hypopnea" }).click();

  await expect
    .poll(() => router.state.location.search)
    .toEqual({ events: EventType.Hypopnea, night: "2030-01-12" });
  expect(router.history.location.pathname).toBe("/night/2030-01-12");
});

it("goes back to last night on the default range", async () => {
  const api = apiWith(STATUS);
  preloadTrends(api, WEEK_AROUND, night("2030-01-12"));
  preloadTrends(
    api,
    { step: SummaryStep.Week, from: Temporal.PlainDate.from("2029-12-02"), to: LAST_NIGHT },
    { lastNight: LAST_NIGHT },
  );
  const { screen, router } = await renderAt("/night/2030-01-12", api);

  await screen.getByRole("link", { name: "Back to last night" }).click();

  await expect.element(screen.getByText("Last night · Fri, Mar 1 → Sat, Mar 2")).toBeVisible();
  expect(router.history.location.pathname).toBe("/trends/week/2029-12-02/2030-03-01");
});

it('shows "No nights yet" on /trends before the first import', async () => {
  const { screen } = await renderAt("/trends", apiWith({ ...STATUS, nights: null }));

  await expect.element(screen.getByRole("heading", { name: "No nights yet" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Trends" }))
    .toHaveAttribute("aria-current", "page");
});

it.each([
  "/trends/day/2030-01-01/2030-01-31",
  "/trends/week/2030-01-31/2030-01-01",
  "/trends/week/2030-01-01/2030-02-30",
  "/night/foo",
  "/night/2030-02-30",
])("shows the not-found panel for %s", async (path) => {
  const { screen } = await renderAt(path);

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
});

it("loads /explore and marks Explore as the current page", async () => {
  const { screen } = await renderAt("/explore");

  await expect.element(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Explore" }))
    .toHaveAttribute("aria-current", "page");
});

it("shows only the display name when the device model is null", async () => {
  const { screen } = await renderAt("/explore", apiWith({ ...STATUS, deviceModel: null }));

  await expect.element(screen.getByText("Robin", { exact: true })).toBeVisible();
});

it("shows the display name and device model that app.status returns", async () => {
  const api = createApi(
    async () =>
      await Promise.resolve(Response.json([{ result: { data: transformer.serialize(STATUS) } }])),
  );
  const { screen } = await renderAt("/explore", api);

  await expect.element(screen.getByText("Robin · AirSense 10")).toBeVisible();
});

it("shows the header and the loading panel while app.status loads", async () => {
  const api = createApi(async () => await new Promise<Response>(() => undefined));
  const { screen } = await renderAt("/explore", api);

  await expect.element(screen.getByRole("link", { name: "Explore" })).toBeVisible();
  await expect.element(screen.getByText("Loading…")).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Explore" })).not.toBeInTheDocument();
});

it("shows the header and the no-access panel when app.status returns 403", async () => {
  const api = createApi(
    async () => await Promise.resolve(Response.json({ error: "not_allowed" }, { status: 403 })),
  );
  const { screen } = await renderAt("/explore", api);

  await expect.element(screen.getByRole("heading", { level: 1, name: "No access" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Trends" })).toBeVisible();
});

it("loads the page after Retry when the first app.status request fails", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    // A 4xx other than 403 shows the failure panel at once, with no retries first.
    .mockResolvedValueOnce(Response.json({ error: "bad_request" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json([{ result: { data: transformer.serialize(STATUS) } }]));
  const { screen } = await renderAt("/explore", createApi(fetch));

  await screen.getByRole("button", { name: "Retry" }).click();

  await expect.element(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  await expect.element(screen.getByText("Robin · AirSense 10")).toBeVisible();
});

it("keeps the status it has when a later navigation can't refresh it", async () => {
  const api = createApi(async () => await Promise.reject(new TypeError("Failed to fetch")));
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS, {
    updatedAt: Date.now() - 120_000,
  });
  const { screen } = await renderAt("/explore", api);

  await expect.element(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  await expect.element(screen.getByText("Robin · AirSense 10")).toBeVisible();
});

it("shows the no-access panel for an API error with status 403", async () => {
  const screen = await renderThrowing(responseError(403));

  await expect.element(screen.getByRole("heading", { level: 1, name: "No access" })).toBeVisible();
  await expect.element(screen.getByText("HTTP 403")).not.toBeInTheDocument();
});

it("shows any other error's raw text and a Retry button", async () => {
  const screen = await renderThrowing(new Error("<b>summary.range</b> failed"));

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Couldn’t load this page" }))
    .toBeVisible();
  await expect.element(screen.getByText("Error: <b>summary.range</b> failed")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});

it("shows the not-found panel for an unknown path", async () => {
  const { screen } = await renderAt("/trend");

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
  await expect.element(screen.getByText("/trend", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Go to Trends" })).toBeVisible();
});

it("filters the list by the picked categories and leaves the open note on screen", async () => {
  // At 1024 px and up, the list shows beside the open note.
  await page.viewport(1280, 800);
  const api = apiWith(STATUS);
  preloadNotes(api);
  api.queryClient.setQueryData(createNotesQueries(api.trpc).note(6).queryKey, ILLNESS_NOTE);
  const { screen, router } = await renderAt("/notes/6?category=illness", api);
  const rows = screen.getByRole("listitem");

  const filter = screen.getByRole("combobox", { name: "Categories" });

  // Loading the notes page's code on the first visit can take longer than the default timeout.
  await expect.element(filter, { timeout: 10_000 }).toBeVisible();
  expect(rows.elements()).toHaveLength(1);

  await filter.fill("med");
  await screen.getByRole("option", { name: "medication" }).click();

  await expect
    .poll(() => router.state.location.search)
    .toEqual({ category: [NoteCategory.Illness, NoteCategory.Medication] });
  expect(router.state.location.pathname).toBe("/notes/6");
  // Role queries can't find the rest of the page while the options are open, so Escape closes them
  // first.
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => rows.elements()).toHaveLength(2);
  await expect
    .element(screen.getByRole("link", { name: "Nov 12, 2026", exact: false }))
    .toHaveAttribute("aria-current", "page");
});

it("shows the not-found panel for a note ID that isn't a positive integer", async () => {
  const api = apiWith(STATUS);
  preloadNotes(api);
  const { screen } = await renderAt("/notes/abc", api);

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
});

it("shows the not-found panel when notes.get returns NOT_FOUND", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
    Response.json(
      [
        {
          error: transformer.serialize({
            message: "No such note",
            code: -32_004,
            data: { code: "NOT_FOUND", httpStatus: 404 },
          }),
        },
      ],
      { status: 404 },
    ),
  );
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  preloadNotes(api);
  const { screen } = await renderAt("/notes/99", api);

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining("/trpc/notes.get?"),
    expect.anything(),
  );
});

it("deletes a note, then Undo restores it and opens it again", async () => {
  const deleted = { ...ILLNESS_NOTE, deletedAt: Temporal.Instant.from("2026-11-20T15:00:00Z") };
  const results: Record<string, unknown> = {
    "notes.delete": deleted,
    "notes.restore": ILLNESS_NOTE,
    "notes.list": NOTES,
    "notes.get": ILLNESS_NOTE,
  };
  // Responds to each call in a batch, such as /trpc/notes.delete?batch=1, with the result for that
  // procedure from `results`. After a `notes.delete` call, the `notes.list` result leaves out the
  // deleted note.
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input, "http://localhost");
    const names = url.pathname.replace("/trpc/", "").split(",");
    if (names.includes("notes.delete")) {
      results["notes.list"] = NOTES.filter((note) => note.id !== ILLNESS_NOTE.id);
    }

    return await Promise.resolve(
      Response.json(
        names.map((name) => ({ result: { data: transformer.serialize(results[name]) } })),
      ),
    );
  });
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  preloadNotes(api);
  api.queryClient.setQueryData(
    createNotesQueries(api.trpc).note(ILLNESS_NOTE.id).queryKey,
    ILLNESS_NOTE,
  );
  const { screen, router } = await renderAt("/notes/6", api);

  await screen.getByRole("button", { name: "Delete" }).click();
  await screen.getByRole("button", { name: "Delete note" }).click();
  await expect.element(screen.getByText("Note deleted")).toBeVisible();
  expect(router.state.location.pathname).toBe("/notes");
  await expect
    .element(screen.getByRole("link", { name: "Congested, humidifier up a step.", exact: false }))
    .not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Undo" }).click();

  await expect.poll(() => router.state.location.pathname).toBe("/notes/6");
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining("notes.restore"), expect.anything());
});

it("shows the not-found panel for a deleted note's edit page", async () => {
  const api = apiWith(STATUS);
  preloadNotes(api);
  api.queryClient.setQueryData(createNotesQueries(api.trpc).note(ILLNESS_NOTE.id).queryKey, {
    ...ILLNESS_NOTE,
    deletedAt: Temporal.Instant.from("2026-11-20T15:00:00Z"),
  });
  const { screen } = await renderAt("/notes/6/edit", api);

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
});

/**
 * Returns a fetch mock that responds to each procedure in a tRPC batch with `results[procedure]`,
 * or with `error` when the procedure matches `error.procedure`.
 */
function batchFetch(
  results: Record<string, unknown>,
  error?: { procedure: string; code: string; httpStatus: number },
): ReturnType<typeof vi.fn<typeof globalThis.fetch>> {
  return vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input, "http://localhost");
    const names = url.pathname.replace("/trpc/", "").split(",");

    return await Promise.resolve(
      Response.json(
        names.map((name) =>
          name === error?.procedure
            ? {
                error: transformer.serialize({
                  message: "No such note",
                  code: -32_004,
                  data: { code: error.code, httpStatus: error.httpStatus },
                }),
              }
            : { result: { data: transformer.serialize(results[name]) } },
        ),
        error === undefined ? {} : { status: error.httpStatus },
      ),
    );
  });
}

async function renderEdit(fetch: typeof globalThis.fetch) {
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  preloadNotes(api);
  api.queryClient.setQueryData(
    createNotesQueries(api.trpc).note(ILLNESS_NOTE.id).queryKey,
    ILLNESS_NOTE,
  );

  return { ...(await renderAt("/notes/6/edit", api)), api };
}

/** Returns the parsed body of each `notes.update` request that `fetch` received, in order. */
function listUpdates(fetch: ReturnType<typeof batchFetch>): unknown[] {
  return fetch.mock.calls
    .filter(([input]) => typeof input === "string" && input.includes("notes.update"))
    .map(([, init]): unknown => JSON.parse(typeof init?.body === "string" ? init.body : ""));
}

/** Returns the body of a request that calls one procedure with `input`. */
const batchOf = (input: UpdateNote): unknown => ({ "0": transformer.serialize(input) });

it("sends only the ID, loadedUpdatedAt, and the category when only the category changed", async () => {
  const fetch = batchFetch({
    "notes.update": { ...ILLNESS_NOTE, category: NoteCategory.Equipment },
    "notes.list": NOTES,
  });
  const { screen, router } = await renderEdit(fetch);

  await screen.getByRole("combobox", { name: "Category" }).click();
  await screen.getByRole("option", { name: "equipment" }).click();
  await screen.getByRole("button", { name: "Save note" }).click();

  await expect.poll(() => router.state.location.pathname).toBe("/notes/6");
  expect(listUpdates(fetch)).toEqual([
    batchOf({ id: 6, loadedUpdatedAt: null, category: NoteCategory.Equipment }),
  ]);
});

// Contains the note after Sam changed its category and body.
const SAMS_EDIT: Note = {
  ...ILLNESS_NOTE,
  category: NoteCategory.Other,
  body: "Sam's text.",
  updatedAt: Temporal.Instant.from("2026-11-13T15:00:00.123456Z"),
  updatedByEmail: "sam@example.com",
  updatedByName: "Sam",
  updatedByChannel: Channel.Web,
};
const CONFLICT = { procedure: "notes.update", code: "CONFLICT", httpStatus: 409 };

it("keeps the typed body after a conflict, and sends the stored updatedAt with the next save", async () => {
  const fetch = batchFetch({
    "notes.get": SAMS_EDIT,
    "notes.update": { ...SAMS_EDIT, body: "Edited." },
    "notes.list": NOTES,
  });
  fetch.mockImplementationOnce(batchFetch({}, CONFLICT));
  const { screen, router } = await renderEdit(fetch);
  const body = screen.getByRole("textbox", { name: "Body" });

  await body.fill("Edited.");
  await screen.getByRole("button", { name: "Save note" }).click();

  // The message lists only the fields that Sam changed.
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "Sam changed this note after you opened it. If you save again, your changes replace theirs in any field that you both changed. Cancel discards your edit.CategoryotherBodySam's text.",
    );
  await expect.element(body).toHaveValue("Edited.");

  await screen.getByRole("button", { name: "Save note" }).click();

  await expect.poll(() => router.state.location.pathname).toBe("/notes/6");
  // The second save omits the category, so it doesn't overwrite Sam's.
  expect(listUpdates(fetch)).toEqual([
    batchOf({ id: 6, loadedUpdatedAt: null, body: "Edited." }),
    batchOf({ id: 6, loadedUpdatedAt: SAMS_EDIT.updatedAt, body: "Edited." }),
  ]);
});

it("links to the note when someone edits and then deletes it while the form is open", async () => {
  const fetch = batchFetch({
    "notes.get": { ...SAMS_EDIT, deletedAt: Temporal.Instant.from("2026-11-20T15:00:00Z") },
  });
  fetch.mockImplementationOnce(batchFetch({}, CONFLICT));
  const { screen } = await renderEdit(fetch);

  await screen.getByRole("textbox", { name: "Body" }).fill("Edited.");
  await screen.getByRole("button", { name: "Save note" }).click();

  await expect.element(screen.getByRole("link", { name: "Restore it" })).toBeVisible();
});

it("shows the second note's body after going from one note's edit page to another's", async () => {
  const { screen, router, api } = await renderEdit(batchFetch({}));
  api.queryClient.setQueryData(createNotesQueries(api.trpc).note(4).queryKey, {
    ...SAMS_EDIT,
    id: 4,
  });
  const body = screen.getByRole("textbox", { name: "Body" });
  await expect.element(body).toHaveValue(ILLNESS_NOTE.body);

  await router.navigate({ to: "/notes/$id/edit", params: { id: "4" }, search: true });

  await expect.element(body).toHaveValue(SAMS_EDIT.body);
});

it("sends only the typed body when the cached note changes while the form is open", async () => {
  const fetch = batchFetch({ "notes.update": SAMS_EDIT, "notes.list": NOTES });
  const { screen, router, api } = await renderEdit(fetch);
  const body = screen.getByRole("textbox", { name: "Body" });
  await body.fill("Edited.");

  api.queryClient.setQueryData(createNotesQueries(api.trpc).note(6).queryKey, SAMS_EDIT);
  await screen.getByRole("button", { name: "Save note" }).click();

  await expect.poll(() => router.state.location.pathname).toBe("/notes/6");
  expect(listUpdates(fetch)).toEqual([batchOf({ id: 6, loadedUpdatedAt: null, body: "Edited." })]);
});

it("opens the history, and saves an earlier version's values as an edit of the current note", async () => {
  const [latest, , second] = ILLNESS_VERSIONS;
  const fetch = batchFetch({
    "notes.versions": ILLNESS_VERSIONS,
    "notes.update": latest.note,
    "notes.list": NOTES,
  });
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  preloadNotes(api);
  // The page cached the second version before two later edits.
  api.queryClient.setQueryData(createNotesQueries(api.trpc).note(6).queryKey, second?.note);
  await page.viewport(1280, 800);
  const { screen, router } = await renderAt("/notes/6", api);

  await screen.getByRole("button", { name: "edited by Sam Nov 13, 2026" }).click();
  await expect.element(screen.getByText("latest", { exact: false })).toBeVisible();
  expect(screen.getByRole("link", { name: "Edit from this version" }).query()).toBeNull();

  screen.getByRole("slider", { name: "Version" }).element().focus();
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  await expect.element(screen.getByText("Category:", { exact: false })).toBeVisible();
  await screen.getByRole("link", { name: "Edit from this version" }).click();

  await expect
    .element(screen.getByRole("textbox", { name: "Body" }))
    .toHaveValue("Congested, humidifier up a step.");
  await screen.getByRole("button", { name: "Save note" }).click();

  await expect.poll(() => router.state.location.href).toBe("/notes/6");
  expect(second?.note.lastNight).toBeNull();
  expect(listUpdates(fetch)).toEqual([
    batchOf({
      id: 6,
      loadedUpdatedAt: latest.savedAt,
      lastNight: null,
      body: "Congested, humidifier up a step.",
    }),
  ]);
});

it("links to the note when the server rejects a save with NOT_FOUND", async () => {
  const { screen } = await renderEdit(
    batchFetch({}, { procedure: "notes.update", code: "NOT_FOUND", httpStatus: 404 }),
  );

  await screen.getByRole("textbox", { name: "Body" }).fill("Edited.");
  await screen.getByRole("button", { name: "Save note" }).click();

  await expect.element(screen.getByText("This note was deleted.", { exact: false })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Restore it" }))
    .toHaveAttribute("href", "/notes/6");
});
