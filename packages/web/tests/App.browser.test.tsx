import type { AppStatus } from "@airway/contract/api/status";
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
import { createAppRouter } from "../src/router.tsx";
import "../src/styles/base.css";
import { takeScreenshots } from "./support/screenshots.ts";

async function renderAt(
  path: string,
  status: Pick<AppStatus, "displayName" | "deviceModel"> = {
    displayName: "Robin",
    deviceModel: "AirSense 10",
  },
): ReturnType<typeof render> {
  const router = createAppRouter({
    context: { status },
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  return await render(<RouterProvider router={router} />);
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

it("renders the shell on /trends with Trends as the current page", async () => {
  const screen = await renderAt("/trends");

  await expect.element(screen.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  await expect.element(screen.getByText("Robin · AirSense 10")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Trends" }))
    .toHaveAttribute("aria-current", "page");
  await expect
    .element(screen.getByRole("link", { name: "Explore" }))
    .not.toHaveAttribute("aria-current");
  await takeScreenshots("shell");
});

it("redirects / to /trends", async () => {
  const screen = await renderAt("/");

  await expect.element(screen.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
});

it("loads /explore and marks Explore as the current page", async () => {
  const screen = await renderAt("/explore");

  await expect.element(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Explore" }))
    .toHaveAttribute("aria-current", "page");
});

it("shows only the display name when the device model is null", async () => {
  const screen = await renderAt("/trends", { displayName: "Robin", deviceModel: null });

  await expect.element(screen.getByText("Robin", { exact: true })).toBeVisible();
});

it("shows the no-access panel for an error with status 403", async () => {
  const screen = await renderThrowing(Object.assign(new Error("FORBIDDEN"), { status: 403 }));

  await expect.element(screen.getByRole("heading", { level: 1, name: "No access" })).toBeVisible();
  await expect.element(screen.getByText("FORBIDDEN")).not.toBeInTheDocument();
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
  const screen = await renderAt("/trend");

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Page not found" }))
    .toBeVisible();
  await expect.element(screen.getByText("/trend", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Go to Trends" })).toBeVisible();
});
