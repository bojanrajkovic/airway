import { SummaryStep } from "@airway/contract/api/summary";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Chart } from "../../src/charts/Chart.tsx";
import { echarts } from "../../src/charts/echarts.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";

const NAME = "<img src=x onerror=alert(1)>";

it("shows a series name as text in the tooltip", async () => {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="AHI on three synthetic nights"
        height={120}
        x={{
          kind: "night",
          step: SummaryStep.Night,
          buckets: ["2026-11-23", "2026-11-24", "2026-11-25"].map((night) =>
            Temporal.PlainDate.from(night),
          ),
        }}
        series={[{ type: "line", name: NAME, unit: { unit: "/h", decimals: 1 }, data: [2, 3, 1] }]}
        option={{ yAxis: { type: "value" } }}
      />
    </HomeZoneProvider>,
  );
  const container = screen.getByRole("img").element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();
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
