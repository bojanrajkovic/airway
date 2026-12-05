import { SummaryStep } from "@airway/contract/api/summary";
import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { LineTile } from "../../src/trends/LineTile.tsx";
import "../../src/styles/base.css";
import { nightsMetric, rangeSummary, therapyFill } from "../support/summaries.ts";

it("creates an offscreen tile's chart once the page scrolls to the tile", async () => {
  await page.viewport(400, 600);
  const range = {
    step: SummaryStep.Week,
    from: Temporal.PlainDate.from("2030-09-02"),
    to: Temporal.PlainDate.from("2030-11-24"),
  };
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <div style={{ height: 3000 }} />
      <LineTile
        href="/explore"
        markers={[]}
        metric={nightsMetric("ahi")}
        summary={rangeSummary(range, therapyFill(range.step))}
        title="AHI"
      />
    </HomeZoneProvider>,
  );
  const tile = screen.getByRole("link");

  await expect.element(tile).toBeInTheDocument();
  expect(tile.element().querySelector("canvas")).toBeNull();

  window.scrollTo(0, document.body.scrollHeight);
  await expect.poll(() => tile.element().querySelector("canvas")).not.toBeNull();
});
