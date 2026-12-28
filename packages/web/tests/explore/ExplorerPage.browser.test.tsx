import type { AppStatus } from "@airway/contract/api/status";
import { RuleSet } from "@airway/contract/profile";
import { toCanonicalJson } from "@airway/contract/query/canonical";
import { CalculationOp, type QuerySpec } from "@airway/contract/query/spec";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { transformer } from "@airway/contract/transformer";
import { focusManager } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import { switchDataset } from "../../src/explore/draft.ts";
import { toAllGroupsSpec, buildRunOptions } from "../../src/explore/queries.ts";
import { createAppRouter } from "../../src/router.tsx";
import {
  eventRows,
  eventsByType,
  queryResult,
  querySpec,
  STORY_NIGHTS,
} from "../support/results.ts";
import "../../src/styles/base.css";

const STATUS: AppStatus = {
  displayName: "Robin",
  age: { years: 9, months: 2 },
  ruleSet: RuleSet.Pediatric,
  deviceModel: "AirSense 10",
  timeZone: "America/New_York",
  nights: { first: STORY_NIGHTS.from, last: STORY_NIGHTS.to },
  derivedVersion: 1,
};

const { spec, result } = eventsByType();
const RUN = { ...result, link: null, shortLink: "https://airway.example/s/abcdefghjk" };
const ALL_GROUPS = queryResult(toAllGroupsSpec(spec), {
  nights: STORY_NIGHTS,
  groups: [{ breakdowns: [], totals: [427, 19.8], values: () => null }],
});

/** Resolves to the response that the mocked server sends for `query.run`. */
type Reply = (signal: AbortSignal | null) => Promise<Response>;

const ok =
  (data: unknown): Reply =>
  async () =>
    await Promise.resolve(Response.json({ result: { data: transformer.serialize(data) } }));

const ERROR = {
  error: transformer.serialize({ message: "The database is down.", code: -32_603, data: {} }),
};

const failing: Reply = async () => await Promise.resolve(Response.json(ERROR, { status: 500 }));

// What the mocked server returns for each batched procedure.
const BATCHED: Record<string, unknown> = {
  "query.tile": ALL_GROUPS,
  "summary.settingsChanges": [],
  "notes.list": [],
  "query.rows": eventRows(Temporal.PlainDate.from("2026-11-23"), 3),
};

const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : input.toString();

/**
 * Returns a `fetch` that responds to `query.run` with `run`. It responds to a batched procedure
 * with an error when `failures` lists the procedure, and otherwise with the procedure's data from
 * `batched` if `batched` lists the procedure, or from `BATCHED` if it doesn't.
 */
function server(
  run: Reply,
  failures: string[] = [],
  batched: Record<string, unknown> = {},
): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input, init) => {
    if (isRun(input)) {
      return await run(init?.signal ?? null);
    }

    const paths = new URL(urlOf(input), location.href).pathname.replace("/trpc/", "").split(",");
    const bodies = paths.map((path) =>
      failures.includes(path)
        ? ERROR
        : { result: { data: transformer.serialize({ ...BATCHED, ...batched }[path]) } },
    );

    return await Promise.resolve(
      Response.json(bodies, { status: failures.length > 0 ? 207 : 200 }),
    );
  });
}

const isRun = (input: RequestInfo | URL): boolean => urlOf(input).includes("/trpc/query.run");

const runs = (fetch: ReturnType<typeof server>): number =>
  fetch.mock.calls.filter(([input]) => isRun(input)).length;

/** Renders the explorer for `at` (default `spec`) with `app.status` already in the cache. */
async function openWithRouter(fetch: typeof globalThis.fetch, at: QuerySpec = spec) {
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  // Turns off retries so a failed request shows its error at once.
  api.queryClient.setDefaultOptions({ queries: { retry: false } });
  const history = createMemoryHistory({
    initialEntries: [`/explore?q=${encodeURIComponent(toCanonicalJson(at))}`],
  });

  const router = createAppRouter({ context: { api }, history });

  return { screen: await render(<RouterProvider router={router} />), router, api };
}

const open = async (fetch: typeof globalThis.fetch): Promise<Awaited<ReturnType<typeof render>>> =>
  (await openWithRouter(fetch)).screen;

/**
 * Returns an element's effective opacity, which is the product of its own opacity and every
 * ancestor's.
 */
function opacityOf(element: Element): number {
  let opacity = 1;

  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    opacity *= Number(getComputedStyle(node).opacity);
  }

  return opacity;
}

it("runs the link's query once and shows its results with the All groups row", async () => {
  const fetch = server(ok(RUN));
  const screen = await open(fetch);

  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  await expect.element(screen.getByRole("cell", { name: "427" })).toBeVisible();
  expect(runs(fetch)).toBe(1);
});

it("skips running the query again when the window regains focus", async () => {
  const fetch = server(ok(RUN));
  const screen = await open(fetch);
  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();

  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });

  expect(runs(fetch)).toBe(1);
  focusManager.setFocused(undefined);
});

it("aborts the run when the page unmounts", async () => {
  const run = vi.fn<Reply>(async () => await new Promise<Response>(() => undefined));
  const screen = await open(server(run));
  await expect.element(screen.getByText("Running the query…")).toBeVisible();

  await screen.unmount();

  expect(run.mock.calls[0]?.[0]?.aborted).toBe(true);
});

it("shows the server's error and runs the query again on Try again", async () => {
  const run = vi.fn<Reply>().mockImplementationOnce(failing).mockImplementation(ok(RUN));
  const screen = await open(server(run));

  await expect
    .element(screen.getByRole("alert").getByText("The database is down.", { exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Try again" }).click();

  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  expect(run).toHaveBeenCalledTimes(2);
});

it("keeps the results and shows the error above them when running the query again fails", async () => {
  await page.viewport(1280, 800);
  const run = vi
    .fn<Reply>()
    .mockImplementationOnce(ok(RUN))
    .mockImplementationOnce(failing)
    .mockImplementation(ok(RUN));
  const fetch = server(run);
  const allGroupsLoads = (): number =>
    fetch.mock.calls.filter(([input]) => urlOf(input).includes("query.tile")).length;
  const screen = await open(fetch);
  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();

  await screen.getByRole("button", { name: "Run" }).click();

  const alert = screen.getByRole("alert");
  await expect.element(alert.getByText("Couldn’t run the query again.")).toBeVisible();
  await expect.element(alert.getByText("The database is down.", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("cell", { name: "427" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Link" })).toBeEnabled();

  // Selecting a table row lists that group's rows from the result on screen, without another run.
  await screen.getByRole("rowheader", { name: "Central apnea" }).click();
  await expect.element(screen.getByText("Central apnea · 3 rows")).toBeVisible();
  expect(run).toHaveBeenCalledTimes(2);
  expect(allGroupsLoads()).toBe(2);

  await screen.getByRole("button", { name: "Try again" }).click();

  await expect.element(alert).not.toBeInTheDocument();
  await expect.element(screen.getByRole("cell", { name: "427" })).toBeVisible();
  expect(run).toHaveBeenCalledTimes(3);
  expect(allGroupsLoads()).toBe(3);
});

it("keeps the group rows when the All groups row fails to load", async () => {
  const screen = await open(server(ok(RUN), ["query.tile"]));

  await expect
    .element(screen.getByText("Couldn’t load the “All groups” row", { exact: false }))
    .toBeVisible();
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
});

it("draws the charts without markers when the notes fail to load", async () => {
  const screen = await open(server(ok(RUN), ["notes.list"]));

  await expect
    .element(
      screen.getByText("Couldn’t load the settings changes and notes for the charts", {
        exact: false,
      }),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "COUNT events per week" }))
    .toBeVisible();
});

it("opens the Rows tab in the side panel when a table row is selected below 1024 px", async () => {
  await page.viewport(800, 800);
  const fetch = server(ok(RUN));
  const screen = await open(fetch);
  const row = screen.getByRole("rowheader", { name: "Central apnea" });

  await row.click();

  const dialog = screen.getByRole("dialog", { name: "Rows and history" });
  await expect
    .element(dialog.getByRole("tab", { name: "Rows" }))
    .toHaveAttribute("aria-selected", "true");
  await expect
    .element(dialog.getByRole("heading", { name: "Sep 4 – Dec 2, 2026 · 90 nights" }))
    .toBeVisible();
  await expect.element(dialog.getByText("Central apnea · 3 rows")).toBeVisible();

  // The query.rows request sends the group's type and the result's nights, and leaves out the bucket.
  const inputs = fetch.mock.calls.flatMap(([input]) => {
    const url = new URL(urlOf(input), location.href);

    return url.pathname.includes("query.rows") ? [url.searchParams.get("input") ?? ""] : [];
  });
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).toContain('"breakdowns":["central_apnea"]');
  expect(inputs[0]).toContain('"nights":{"from":"2026-09-04","to":"2026-12-02"}');
  expect(inputs[0]).not.toContain('"bucket"');

  // The open dialog hides the page behind it, so the test checks the row after the dialog closes.
  await userEvent.keyboard("{Escape}");
  await expect.element(row.getByRole("button")).toHaveAttribute("aria-pressed", "true");
});

it("moves the selection with the arrow keys and lists the selected bucket's rows on Enter", async () => {
  await page.viewport(1280, 800);
  const fetch = server(ok(RUN));
  const screen = await open(fetch);
  const chart = screen.getByRole("application", { name: "COUNT events per week", exact: false });
  const rowRequests = (): number =>
    fetch.mock.calls.filter(([input]) => urlOf(input).includes("query.rows")).length;

  await expect.element(chart).toBeVisible();
  chart.element().focus();
  await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowDown}");

  await expect.element(screen.getByText("Selected: Sep 7 – 13 · Central apnea")).toBeVisible();
  expect(rowRequests()).toBe(0);

  await userEvent.keyboard("{Enter}");

  await expect
    .element(screen.getByRole("heading", { name: "Sep 7 – 13", exact: true }))
    .toBeVisible();
  expect(rowRequests()).toBe(1);
});

it("keeps a dataset switch in the draft until Run and lists the clauses that the switch removed", async () => {
  await page.viewport(1280, 800);
  const fetch = server(ok(RUN));
  const { screen, router } = await openWithRouter(fetch);
  const allGroups = screen.getByRole("rowheader", { name: "All groups" });
  await expect.element(allGroups).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Link" })).toBeEnabled();
  const before = router.state.location.href;

  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "nights" }).click();

  await expect
    .element(screen.getByText("Removed unsupported clauses: P95(duration), breakdown by type."))
    .toBeVisible();
  await expect.element(screen.getByText("Edited, not run yet")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Link" })).toBeDisabled();
  expect(opacityOf(allGroups.element())).toBe(0.5);
  expect(router.state.location.href).toBe(before);
  expect(runs(fetch)).toBe(1);

  await screen.getByRole("button", { name: "Run" }).click();

  await expect.element(screen.getByText("Edited, not run yet")).not.toBeInTheDocument();
  expect(router.state.location.search).toStrictEqual({
    q: toCanonicalJson({
      ...spec,
      dataset: "nights",
      calculations: [{ op: CalculationOp.Count }],
      breakdowns: [],
    }),
  });
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  expect(opacityOf(screen.getByRole("rowheader", { name: "Obstructive apnea" }).element())).toBe(1);
  expect(runs(fetch)).toBe(2);
});

it("runs the draft on Shift+Enter in the builder", async () => {
  await page.viewport(1280, 800);
  const { screen, router } = await openWithRouter(server(ok(RUN)));
  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "sessions" }).click();

  // The list closes with a transition, and focus returns to the Dataset select when the transition ends.
  await expect
    .element(screen.getByRole("combobox", { name: "Dataset" }).getByText("sessions"))
    .toBeVisible();
  await expect.element(screen.getByRole("combobox", { name: "Dataset" })).toHaveFocus();

  await userEvent.keyboard("{Enter}{Escape}");
  expect(router.state.location.search.q).toBe(toCanonicalJson(spec));
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");

  await expect.element(screen.getByText("Edited, not run yet")).not.toBeInTheDocument();
  expect(router.state.location.search.q).toContain('"dataset":"sessions"');
});

it("runs an unchanged draft again on Run, and skips a run when the window regains focus", async () => {
  await page.viewport(1280, 800);
  const fetch = server(ok(RUN));
  const screen = await open(fetch);
  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();

  await screen.getByRole("button", { name: "Run" }).click();

  await expect.poll(() => runs(fetch)).toBe(2);
  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });
  expect(runs(fetch)).toBe(2);
  focusManager.setFocused(undefined);
});

it("runs an edited draft again when its result is already cached, and reuses it on Back", async () => {
  await page.viewport(1280, 800);
  const weekly = querySpec({ v: 2, dataset: "events", nights: { last: 30 }, granularity: "week" });
  const nightly = switchDataset(weekly, "nights").spec;
  const fetch = server(ok(RUN));
  const { screen, router } = await openWithRouter(fetch, nightly);
  await expect.element(screen.getByRole("button", { name: "Run" })).toBeVisible();
  await expect.poll(() => runs(fetch)).toBe(1);
  await router.navigate({ to: "/explore", search: { q: toCanonicalJson(weekly) } });
  await expect.poll(() => runs(fetch)).toBe(2);

  // Switching back to nights makes the draft the first query, whose result is cached.
  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "nights" }).click();
  await screen.getByRole("button", { name: "Run" }).click();

  await expect.poll(() => runs(fetch)).toBe(3);
  router.history.back();
  await expect
    .element(screen.getByRole("combobox", { name: "Dataset" }).getByText("events"))
    .toBeVisible();
  expect(runs(fetch)).toBe(3);
});

// Twenty filters, each listing 50 session numbers, put this query's link over the 4,000-character
// limit.
const LONG = querySpec({
  v: 2,
  dataset: "events",
  nights: { last: 30 },
  where: {
    and: Array.from({ length: 20 }, (_, filter) => ({
      column: "session",
      op: "in",
      value: Array.from({ length: 50 }, (_, index) => 1000 + filter * 50 + index),
    })),
  },
});
const LONG_SESSIONS = switchDataset(LONG, "sessions").spec;

it("runs a draft over the link limit once and opens its short link", async () => {
  await page.viewport(1280, 800);
  const fetch = server(ok(RUN), [], {
    "links.resolve": { kind: ShortLinkKind.Spec, spec: LONG_SESSIONS },
  });
  const { screen, router } = await openWithRouter(fetch, LONG);
  await expect.poll(() => runs(fetch)).toBe(1);

  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "sessions" }).click();
  await screen.getByRole("button", { name: "Run" }).click();

  await expect.poll(() => router.state.location.pathname).toBe("/s/abcdefghjk");
  await expect
    .element(screen.getByRole("combobox", { name: "Dataset" }).getByText("sessions"))
    .toBeVisible();
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  expect(runs(fetch)).toBe(2);
});

it("keeps Run disabled for a draft over the link limit until its short link opens", async () => {
  await page.viewport(1280, 800);
  const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
  const respond = server(ok(RUN), [], {
    "links.resolve": { kind: ShortLinkKind.Spec, spec: LONG_SESSIONS },
  });

  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (urlOf(input).includes("links.resolve")) {
      await hold;
    }

    return await respond(input, init);
  });

  const { screen, router, api } = await openWithRouter(fetch, LONG);
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();

  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "sessions" }).click();
  await screen.getByRole("button", { name: "Run" }).click();
  await expect
    .poll(() => api.queryClient.getQueryState(buildRunOptions(api, LONG_SESSIONS).queryKey)?.status)
    .toBe("success");
  // Gives the page time to render after the run returns.
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });

  await expect.element(screen.getByRole("button", { name: "Running…" })).toBeDisabled();
  release(undefined);
  await expect.poll(() => router.state.location.pathname).toBe("/s/abcdefghjk");
  expect(runs(fetch)).toBe(2);
});

it("stays on the page that the user opens while a draft over the link limit runs", async () => {
  await page.viewport(1280, 800);
  const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
  const run = vi
    .fn<Reply>()
    .mockImplementationOnce(ok(RUN))
    .mockImplementation(async (signal) => {
      await hold;

      return await ok(RUN)(signal);
    });
  const { screen, router, api } = await openWithRouter(server(run), LONG);
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();

  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "sessions" }).click();
  await screen.getByRole("button", { name: "Run" }).click();
  await expect.element(screen.getByRole("button", { name: "Running…" })).toBeVisible();

  await router.navigate({ to: "/explore/sql" });
  release(undefined);

  await expect
    .poll(() => api.queryClient.getQueryState(buildRunOptions(api, LONG_SESSIONS).queryKey)?.status)
    .toBe("success");
  expect(router.state.location.pathname).toBe("/explore/sql");
});

it("keeps the URL and shows the error beside Run when `query.run` fails for a draft over the link limit", async () => {
  await page.viewport(1280, 800);
  const run = vi.fn<Reply>().mockImplementationOnce(ok(RUN)).mockImplementation(failing);
  const { screen, router } = await openWithRouter(server(run), LONG);
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  const before = router.state.location.href;

  await screen.getByRole("combobox", { name: "Dataset" }).click();
  await screen.getByRole("option", { name: "sessions" }).click();
  await screen.getByRole("button", { name: "Run" }).click();

  await expect.element(screen.getByText("The database is down.", { exact: true })).toBeVisible();
  expect(router.state.location.href).toBe(before);
});

it("removes the brackets that don't change which rows match when the reader presses Run", async () => {
  await page.viewport(1280, 800);
  const at = querySpec({
    ...spec,
    where: { and: [1, 2, 3].map((value) => ({ column: "session", op: "=", value })) },
  });
  const { screen } = await openWithRouter(server(ok({ ...RUN, spec: at })), at);
  const inside = screen.getByRole("button", { name: "Add filter inside these brackets" });

  await screen.getByRole("button", { name: "and, change to or" }).nth(1).click();
  await screen.getByRole("button", { name: "or, change to and" }).click();
  await expect.element(inside).toBeVisible();

  await screen.getByRole("button", { name: "Run", exact: true }).click();

  await expect.element(inside).not.toBeInTheDocument();
});

it("closes a filter's popover on Shift+Enter, because Run can change the filter's place in the query", async () => {
  await page.viewport(1280, 800);
  const at = querySpec({
    ...spec,
    where: { and: [1, 2, 3].map((value) => ({ column: "session", op: "=", value })) },
  });
  const { screen } = await openWithRouter(server(ok({ ...RUN, spec: at })), at);

  await screen.getByRole("button", { name: "and, change to or" }).nth(1).click();
  await screen.getByRole("button", { name: "or, change to and" }).click();
  await screen.getByRole("button", { name: "session = 3", exact: true }).click();
  await expect.element(screen.getByRole("dialog", { name: "Edit session = 3" })).toBeVisible();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");

  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "session = 3", exact: true }))
    .toHaveFocus();
});
