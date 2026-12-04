import { SummaryStep } from "@airway/contract/api/summary";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Chart } from "../../src/charts/Chart.tsx";
import { echarts } from "../../src/charts/echarts.ts";
import { MARKER_PATHS, type Marker } from "../../src/charts/markers.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";

const NAME = "<img src=x onerror=alert(1)>";
const NIGHTS = ["2026-11-23", "2026-11-24", "2026-11-25"].map((night) =>
  Temporal.PlainDate.from(night),
);

/** Renders a line chart of three synthetic nights and returns its container once ECharts draws. */
async function renderChart(name: string, markers: Marker[]): Promise<HTMLElement> {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="AHI on three synthetic nights"
        height={120}
        x={{ kind: "night", step: SummaryStep.Night, buckets: NIGHTS, markers }}
        series={[{ type: "line", name, unit: { unit: "/h", decimals: 1 }, data: [2, 3, 1] }]}
        option={{ yAxis: { type: "value" } }}
      />
    </HomeZoneProvider>,
  );
  const container = screen.getByRole("img").element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();

  return container;
}

it("shows a series name as text in the tooltip", async () => {
  const container = await renderChart(NAME, []);

  echarts.getInstanceByDom(container)?.dispatchAction({
    type: "showTip",
    seriesIndex: 0,
    dataIndex: 1,
  });

  await expect.poll(() => container.textContent).toContain(NAME);
  expect(container.textContent).toContain("Tue Nov 24 → Wed Nov 25");
  expect(container.textContent).toContain("3.0 /h");
  expect(container.querySelector("img")).toBeNull();
});

it("shows a marker's label as text in the tooltip", async () => {
  const container = await renderChart("AHI", [
    { kind: "note", night: Temporal.PlainDate.from("2026-11-24"), label: NAME },
  ]);

  echarts.getInstanceByDom(container)?.dispatchAction({
    type: "showTip",
    seriesIndex: 0,
    dataIndex: 1,
  });

  await expect.poll(() => container.textContent).toContain(NAME);
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("svg path")?.getAttribute("d")).toBe(MARKER_PATHS.note);
});
