import { beforeEach, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";
import { echarts } from "../../src/charts/echarts.ts";
import { Results } from "../../src/explore/Results.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { eventsByHour } from "../support/results.ts";
import "../../src/styles/base.css";

// An earlier test file can leave the pointer where a table row renders, which hovers that row.
beforeEach(async () => {
  await userEvent.hover(document.body, { position: { x: 0, y: 0 } });
});

/** Renders the results of COUNT of events by hour of night, which has twelve groups. */
async function renderResults(): Promise<Awaited<ReturnType<typeof render>>> {
  return await render(
    <HomeZoneProvider value="America/New_York">
      <Results
        {...eventsByHour()}
        allGroups={null}
        markers={[]}
        onSelect={() => undefined}
        ranAt={Temporal.Instant.from("2026-12-03T02:14Z")}
        selection={null}
      />
    </HomeZoneProvider>,
  );
}

/** Returns the number of lines that the chart draws, once ECharts has drawn it. */
async function lineCount(screen: Awaited<ReturnType<typeof render>>): Promise<number> {
  const container = screen.getByRole("application").element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();
  const series: unknown = echarts.getInstanceByDom(container)?.getOption()["series"];

  return Array.isArray(series) ? series.length : 0;
}

it("draws an uncharted group's line while its row is hovered", async () => {
  const screen = await renderResults();
  // The twelfth group, 20:00, has the fewest events, so the charts leave it out.
  const row = screen.getByRole("row").nth(12);

  await expect.poll(async () => await lineCount(screen)).toBe(10);
  await row.hover();
  await expect.poll(async () => await lineCount(screen)).toBe(11);
  await screen.getByRole("heading", { name: /^COUNT/v }).hover();
  await expect.poll(async () => await lineCount(screen)).toBe(10);
});

it("draws an uncharted group's line while its row has keyboard focus", async () => {
  const screen = await renderResults();

  await expect.poll(async () => await lineCount(screen)).toBe(10);
  // The first Tab focuses the chart, and each Tab after it focuses the next row's button. The
  // twelfth row is twelve more Tabs away, and the chart shows only the first ten rows.
  await userEvent.tab();
  await userEvent.keyboard("{Tab>12/}");
  await expect.poll(async () => await lineCount(screen)).toBe(11);
  await userEvent.keyboard("{Shift>}{Tab>2/}{/Shift}");
  await expect.poll(async () => await lineCount(screen)).toBe(10);
});
