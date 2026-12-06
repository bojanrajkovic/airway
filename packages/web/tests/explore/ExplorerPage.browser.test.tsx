import type { AppStatus } from "@airway/contract/api/status";
import { RuleSet } from "@airway/contract/profile";
import { canonicalJson } from "@airway/contract/query/canonical";
import { transformer } from "@airway/contract/transformer";
import { focusManager } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import { allGroupsSpec } from "../../src/explore/queries.ts";
import { createAppRouter } from "../../src/router.tsx";
import { eventsByType, queryResult, STORY_NIGHTS } from "../support/results.ts";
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

/** Resolves to the response that the mocked server sends for one procedure. */
type Reply = (signal: AbortSignal | null) => Promise<Response>;

const ok = (data: unknown, batched: boolean): Reply => {
  const body = { result: { data: transformer.serialize(data) } };

  return async () => await Promise.resolve(Response.json(batched ? [body] : body));
};

const failing: Reply = async () =>
  await Promise.resolve(
    Response.json(
      {
        error: transformer.serialize({ message: "The database is down.", code: -32_603, data: {} }),
      },
      { status: 500 },
    ),
  );

/** Returns a `fetch` that responds to `query.run` with `run` and to `query.tile` with `tile`. */
function server(
  run: Reply,
  tile: Reply = ok(ALL_GROUPS, true),
): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input, init) => {
    const signal = init?.signal ?? null;

    return isRun(input) ? await run(signal) : await tile(signal);
  });
}

const isRun = (input: RequestInfo | URL): boolean =>
  (input instanceof Request ? input.url : input.toString()).includes("/trpc/query.run");

const runs = (fetch: ReturnType<typeof server>): number =>
  fetch.mock.calls.filter(([input]) => isRun(input)).length;

/** Renders the explorer for `spec`, with `app.status` already in the cache. */
async function open(fetch: typeof globalThis.fetch): Promise<Awaited<ReturnType<typeof render>>> {
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  const history = createMemoryHistory({
    initialEntries: [`/explore?q=${encodeURIComponent(canonicalJson(spec))}`],
  });

  return await render(<RouterProvider router={createAppRouter({ context: { api }, history })} />);
}

it("runs the link's query once and shows its results with the All groups row", async () => {
  const fetch = server(ok(RUN, false));
  const screen = await open(fetch);

  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  await expect.element(screen.getByRole("gridcell", { name: "427" })).toBeVisible();
  expect(runs(fetch)).toBe(1);
});

it("skips the refetch when the window regains focus", async () => {
  const fetch = server(ok(RUN, false));
  const screen = await open(fetch);
  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  const sent = fetch.mock.calls.length;

  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });

  expect(fetch.mock.calls.length).toBe(sent);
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
  const run = vi.fn<Reply>().mockImplementationOnce(failing).mockImplementation(ok(RUN, false));
  const screen = await open(server(run));

  await expect
    .element(screen.getByRole("alert").getByText("The database is down.", { exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Try again" }).click();

  await expect.element(screen.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  expect(run).toHaveBeenCalledTimes(2);
});

it("keeps the group rows when the All groups row fails to load", async () => {
  const screen = await open(server(ok(RUN, false), failing));

  await expect
    .element(screen.getByText("Couldn’t load the “All groups” row", { exact: false }))
    .toBeVisible();
  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
});
