import type { AppStatus } from "@airway/contract/api/status";
import { RuleSet } from "@airway/contract/profile";
import { canonicalJson } from "@airway/contract/query/canonical";
import { transformer } from "@airway/contract/transformer";
import { focusManager } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import { allGroupsSpec } from "../../src/explore/queries.ts";
import { createAppRouter } from "../../src/router.tsx";
import { eventRows, eventsByType, queryResult, STORY_NIGHTS } from "../support/results.ts";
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
const RUN = { ...result, link: null, shortLink: "/s/abcdefghjk" };
const ALL_GROUPS = queryResult(allGroupsSpec(spec), {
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
 * `BATCHED`.
 */
function server(run: Reply, failures: string[] = []): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input, init) => {
    if (isRun(input)) {
      return await run(init?.signal ?? null);
    }

    const paths = new URL(urlOf(input), location.href).pathname.replace("/trpc/", "").split(",");
    const bodies = paths.map((path) =>
      failures.includes(path) ? ERROR : { result: { data: transformer.serialize(BATCHED[path]) } },
    );

    return await Promise.resolve(
      Response.json(bodies, { status: failures.length > 0 ? 207 : 200 }),
    );
  });
}

const isRun = (input: RequestInfo | URL): boolean => urlOf(input).includes("/trpc/query.run");

const runs = (fetch: ReturnType<typeof server>): number =>
  fetch.mock.calls.filter(([input]) => isRun(input)).length;

/** Renders the explorer for `spec`, with `app.status` already in the cache. */
async function open(fetch: typeof globalThis.fetch): Promise<Awaited<ReturnType<typeof render>>> {
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  // Turns off retries so a failed request shows its error at once.
  api.queryClient.setDefaultOptions({ queries: { retry: false } });
  const history = createMemoryHistory({
    initialEntries: [`/explore?q=${encodeURIComponent(canonicalJson(spec))}`],
  });

  return await render(<RouterProvider router={createAppRouter({ context: { api }, history })} />);
}

it("runs the link's query once and shows its results with the All groups row", async () => {
  const fetch = server(ok(RUN));
  const screen = await open(fetch);

  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  await expect.element(screen.getByRole("gridcell", { name: "427" })).toBeVisible();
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
  const row = screen.getByRole("row", { name: "Central apnea" });

  await row.click();

  const dialog = screen.getByRole("dialog", { name: "Rows and history" });
  await expect
    .element(dialog.getByRole("tab", { name: "Rows" }))
    .toHaveAttribute("aria-selected", "true");
  await expect.element(row).toHaveAttribute("aria-selected", "true");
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

  await expect.element(screen.getByText("Selected: Sep 7 – Sep 13 · Central apnea")).toBeVisible();
  expect(rowRequests()).toBe(0);

  await userEvent.keyboard("{Enter}");

  await expect
    .element(screen.getByRole("heading", { name: "Sep 7 – Sep 13", exact: true }))
    .toBeVisible();
  expect(rowRequests()).toBe(1);
});
