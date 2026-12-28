import { SummaryStep } from "@airway/contract/api/summary";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { createApi, type Api } from "../../src/api/trpc.ts";
import "../../src/styles/base.css";
import { NightNav } from "../../src/trends/NightNav.tsx";

const FIRST = Temporal.PlainDate.from("2030-01-05");
const LAST = Temporal.PlainDate.from("2030-03-01");

const failingApi = (): Api =>
  createApi(async () => await Promise.reject(new TypeError("Failed to fetch")));

const renderNav = async (
  night: Temporal.PlainDate,
  api = failingApi(),
): ReturnType<typeof render> => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <NightNav
          api={api}
          events="all"
          imported={{ first: FIRST, last: LAST }}
          lastNight={LAST}
          night={night}
          range={{ step: SummaryStep.Week, from: FIRST, to: LAST }}
        />
      ),
    }),
    history: createMemoryHistory(),
  });

  return await render(<RouterProvider router={router} />);
};

describe("NightNav", () => {
  it('disables "Next night" and hides "Back to last night" on last night', async () => {
    const screen = await renderNav(LAST);

    await expect.element(screen.getByText("Last night · Fri, Mar 1 → Sat, Mar 2")).toBeVisible();
    await expect.element(screen.getByRole("link", { name: "Next night" })).toBeDisabled();
    await expect.element(screen.getByRole("link", { name: "Previous night" })).toBeEnabled();
    await expect
      .element(screen.getByRole("link", { name: "Back to last night" }))
      .not.toBeInTheDocument();
  });

  it("disables Previous night on the first imported night", async () => {
    const screen = await renderNav(FIRST);

    await expect.element(screen.getByRole("link", { name: "Previous night" })).toBeDisabled();
    await expect.element(screen.getByRole("link", { name: "Next night" })).toBeEnabled();
    await expect.element(screen.getByRole("link", { name: "Back to last night" })).toBeVisible();
  });

  it('links "Next night" to the trends address instead of /night when it opens last night', async () => {
    const screen = await renderNav(LAST.subtract({ days: 1 }));

    await expect
      .element(screen.getByRole("link", { name: "Next night" }))
      .toHaveAttribute("href", "/trends/week/2030-01-05/2030-03-01?events=all");
  });

  it("shows the year when the night and last night are in different years", async () => {
    const screen = await renderNav(Temporal.PlainDate.from("2029-12-31"));

    await expect.element(screen.getByText("Mon, Dec 31, 2029 → Tue, Jan 1, 2030")).toBeVisible();
  });
});
