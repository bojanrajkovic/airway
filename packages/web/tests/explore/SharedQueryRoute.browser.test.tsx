import type { AppStatus } from "@airway/contract/api/status";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { RuleSet } from "@airway/contract/profile";
import { transformer } from "@airway/contract/transformer";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import { createAppRouter, type AppRouter } from "../../src/router.tsx";
import { eventsByType, STORY_NIGHTS } from "../support/results.ts";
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

const CODE = "abcdefghjk";
const { spec, result } = eventsByType();

const NOT_FOUND = {
  error: transformer.serialize({
    message: "No link has this code.",
    code: -32_004,
    data: { code: "NOT_FOUND", httpStatus: 404 },
  }),
};

const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : input.toString();

/**
 * Returns a `fetch` that resolves `CODE` to the builder query `spec` and any other code to a
 * not-found error. It returns `result` for `query.run` and `query.tile`, and empty data for the
 * explorer's other calls.
 */
function server(): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(urlOf(input), location.href);

    if (url.pathname.endsWith("/query.run")) {
      const run = { ...result, link: null, shortLink: `/s/${CODE}` };

      return await Promise.resolve(Response.json({ result: { data: transformer.serialize(run) } }));
    }

    const paths = url.pathname.replace("/trpc/", "").split(",");
    const bodies = paths.map((path) => {
      if (path !== "links.resolve") {
        return { result: { data: transformer.serialize(path === "query.tile" ? result : []) } };
      }

      return url.searchParams.get("input")?.includes(CODE) === true
        ? { result: { data: transformer.serialize({ kind: ShortLinkKind.Spec, spec }) } }
        : NOT_FOUND;
    });

    return await Promise.resolve(Response.json(bodies));
  });
}

type Rendered = { screen: Awaited<ReturnType<typeof render>>; router: AppRouter };

/** Renders the app at `path`, with `app.status` already in the cache. */
async function renderAt(path: string, fetch: typeof globalThis.fetch): Promise<Rendered> {
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  const router = createAppRouter({
    context: { api },
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  return { screen: await render(<RouterProvider router={router} />), router };
}

it("opens a short link to a builder query, runs the query once, and stays at /s/$code", async () => {
  const fetch = server();
  const { screen, router } = await renderAt(`/s/${CODE}`, fetch);

  await expect.element(screen.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  expect(router.state.location.pathname).toBe(`/s/${CODE}`);
  expect(fetch.mock.calls.filter(([input]) => urlOf(input).includes("query.run"))).toHaveLength(1);
});

it("shows the not-found page when the server returns 404 for the code", async () => {
  const { screen } = await renderAt("/s/zzzzzzzzzz", server());

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
});
