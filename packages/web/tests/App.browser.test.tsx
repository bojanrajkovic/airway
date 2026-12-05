import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { RouteError } from "../src/layout/RouteError.tsx";
import { createAppRouter, type AppRouter, type RouterContext } from "../src/router.tsx";
import "../src/styles/base.css";
import { responseError } from "./support/errors.ts";

const STATUS: RouterContext["status"] = {
  displayName: "Robin",
  deviceModel: "AirSense 10",
  timeZone: "America/New_York",
  nights: {
    first: Temporal.PlainDate.from("2030-01-05"),
    last: Temporal.PlainDate.from("2030-03-01"),
  },
};

type Rendered = { screen: Awaited<ReturnType<typeof render>>; router: AppRouter };

async function renderAt(path: string, status: RouterContext["status"] = STATUS): Promise<Rendered> {
  const router = createAppRouter({
    context: { status },
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  return { screen: await render(<RouterProvider router={router} />), router };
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

it("renders the shell on a trends range with Trends as the current page", async () => {
  const { screen } = await renderAt("/trends/week/2030-01-01/2030-01-31");

  await expect.element(screen.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  await expect.element(screen.getByText("Robin · AirSense 10")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Trends" }))
    .toHaveAttribute("aria-current", "page");
  await expect
    .element(screen.getByRole("link", { name: "Explore" }))
    .not.toHaveAttribute("aria-current");
});

it("redirects / to a weekly range over the 90 nights that end on the last imported night", async () => {
  const { screen, router } = await renderAt("/");

  await expect.element(screen.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  expect(router.state.location.pathname).toBe("/trends/week/2029-12-02/2030-03-01");
});

it('shows "No nights yet" on /trends before the first import', async () => {
  const { screen } = await renderAt("/trends", { ...STATUS, nights: null });

  await expect.element(screen.getByRole("heading", { name: "No nights yet" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Trends" }))
    .toHaveAttribute("aria-current", "page");
});

it.each([
  "/trends/day/2030-01-01/2030-01-31",
  "/trends/week/2030-01-31/2030-01-01",
  "/trends/week/2030-01-01/2030-02-30",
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
  const { screen } = await renderAt("/explore", { ...STATUS, deviceModel: null });

  await expect.element(screen.getByText("Robin", { exact: true })).toBeVisible();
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
