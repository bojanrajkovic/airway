import type { AppStatus } from "@airway/contract/api/status";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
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
