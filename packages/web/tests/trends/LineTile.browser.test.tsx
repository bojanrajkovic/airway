import { SummaryStep } from "@airway/contract/api/summary";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { LineTile } from "../../src/trends/LineTile.tsx";
import { buildTileSpec } from "../../src/trends/tiles.ts";
import "../../src/styles/base.css";
import { nightsMetric, rangeSummary, therapyFill } from "../support/summaries.ts";

it("creates an offscreen tile's chart once the page scrolls to the tile", async () => {
  await page.viewport(400, 600);
  const range = {
    step: SummaryStep.Week,
    from: Temporal.PlainDate.from("2030-09-02"),
    to: Temporal.PlainDate.from("2030-11-24"),
  };
  // The tile contains a router `Link`, so the test renders the tile in a router's root route.
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <HomeZoneProvider value="America/New_York">
          <div style={{ height: 3000 }} />
          <LineTile
            adjusted={null}
            markers={[]}
            metric={nightsMetric("ahi")}
            spec={buildTileSpec("ahi", range)}
            summary={rangeSummary(range, therapyFill(range.step))}
            title="AHI"
          />
        </HomeZoneProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/trends"] }),
  });
  const screen = await render(<RouterProvider router={router} />);
  const tile = screen.getByRole("link");

  await expect.element(tile).toBeInTheDocument();
  expect(tile.element().querySelector("canvas")).toBeNull();

  window.scrollTo(0, document.body.scrollHeight);
  await expect.poll(() => tile.element().querySelector("canvas")).not.toBeNull();
});
