import type { AppStatus } from "@airway/contract/api/status";
import { RuleSet } from "@airway/contract/profile";
import { createMemoryHistory, RouterProvider, type RouterHistory } from "@tanstack/react-router";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import { createAppRouter, type AppRouter } from "../../src/router.tsx";
import "../../src/styles/base.css";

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

const CANONICAL = '{"v":1,"dataset":"events","nights":{"last":7}}';

type Rendered = {
  screen: Awaited<ReturnType<typeof render>>;
  router: AppRouter;
  history: RouterHistory;
};

/** Renders the app with `paths` as its history, at the last path. */
async function renderAt(...paths: string[]): Promise<Rendered> {
  // The test preloads app.status. A page with a query runs that query, and the fake `fetch` never
  // resolves, so the run stays pending.
  const api = createApi(async () => await new Promise<Response>(() => undefined));
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  const history = createMemoryHistory({ initialEntries: paths, initialIndex: paths.length - 1 });
  const router = createAppRouter({ context: { api }, history });

  return { screen: await render(<RouterProvider router={router} />), router, history };
}

const link = (q: string): string => `/explore?q=${encodeURIComponent(q)}`;

it("rewrites a link with reordered keys to the canonical form and replaces the history entry", async () => {
  const { screen, router, history } = await renderAt(
    "/trends",
    link('{"nights":{"last":7},"dataset":"events","v":1}'),
  );

  await expect.element(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  expect(router.state.location.href).toBe(link(CANONICAL));
  expect(history.length).toBe(2);
});

it("keeps a canonical link as it is", async () => {
  const { screen, router } = await renderAt(link(CANONICAL));

  await expect.element(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  expect(router.state.location.href).toBe(link(CANONICAL));
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("marks Builder as the current view on a link with a query", async () => {
  const { screen } = await renderAt(link(CANONICAL));

  await expect
    .element(screen.getByRole("link", { name: "Builder" }))
    .toHaveAttribute("aria-current", "page");
});

it.for([
  { what: "a version airway doesn't read", q: CANONICAL.replace('"v":1', '"v":2') },
  { what: "text that isn't JSON", q: '{"v":1,"dataset":' },
])("shows the raw text of $what", async ({ q }) => {
  const { screen, router } = await renderAt(link(q));

  await expect
    .element(screen.getByRole("heading", { level: 2, name: "Couldn’t read this link" }))
    .toBeVisible();
  await expect.element(screen.getByText(q, { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Start a new query" })).toBeVisible();
  expect(router.state.location.href).toBe(link(q));
});
