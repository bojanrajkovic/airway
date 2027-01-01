import { SummaryStep } from "@airway/contract/api/summary";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { Chart, type ChartCell } from "../../src/charts/Chart.tsx";
import { echarts } from "../../src/charts/echarts.ts";
import { MARKER_PATHS, type Marker } from "../../src/charts/markers.ts";
import type { ChartPick } from "../../src/charts/pick.ts";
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
  expect(container.textContent).toContain("Tue, Nov 24 → Wed, Nov 25");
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

it("on an instant axis, lists a marker in the tooltip of the first bucket in its night", async () => {
  // Three 15-minute buckets in the synthetic night of Nov 24, which runs from 12:00 on Nov 24 to
  // 12:00 on Nov 25 EST.
  const times = ["2026-11-25T04:00Z", "2026-11-25T04:15Z", "2026-11-25T04:30Z"].map(
    (time) => Temporal.Instant.from(time).epochMilliseconds,
  );
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="Events per 15 minutes on one synthetic night"
        height={120}
        x={{
          kind: "instant",
          from: Temporal.Instant.from("2026-11-24T17:00Z"),
          to: Temporal.Instant.from("2026-11-25T17:00Z"),
          markers: [
            {
              kind: "note",
              night: Temporal.PlainDate.from("2026-11-24"),
              label: "Robin had a cold",
            },
          ],
        }}
        series={[
          {
            type: "line",
            name: "Events",
            unit: { unit: "events", decimals: 0 },
            data: times.map((time, index) => [time, index + 1]),
          },
        ]}
        option={{ yAxis: { type: "value" } }}
      />
    </HomeZoneProvider>,
  );
  const container = screen.getByRole("img").element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();
  const show = (dataIndex: number): void => {
    echarts
      .getInstanceByDom(container)
      ?.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex });
  };

  show(0);
  await expect.poll(() => container.textContent).toContain("Robin had a cold");
  show(1);
  await expect.poll(() => container.textContent).not.toContain("Robin had a cold");
});

it("redraws at the new width when its container resizes right after it mounts", async () => {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="AHI on three synthetic nights"
        height={120}
        x={{ kind: "night", step: SummaryStep.Night, buckets: NIGHTS }}
        series={[{ type: "line", name: "AHI", unit: { unit: "/h", decimals: 1 }, data: [2, 3, 1] }]}
        option={{ yAxis: { type: "value" } }}
      />
    </HomeZoneProvider>,
  );
  const container = screen.getByRole("img").element();
  const parent = container.parentElement;

  if (!(container instanceof HTMLElement) || parent === null) {
    throw new TypeError("expected the chart's container to be an HTML element with a parent");
  }

  // Resizes within a frame of the chart's first draw.
  while (echarts.getInstanceByDom(container)?.getOption() === undefined) {
    await new Promise(requestAnimationFrame);
  }

  parent.style.width = "300px";

  await expect.poll(() => container.querySelector("canvas")?.clientWidth).toBe(300);
});

it("draws with the theme's settings when the chart re-renders while it starts", async () => {
  const chart = (name: string): React.JSX.Element => (
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="AHI on three synthetic nights"
        height={120}
        x={{ kind: "night", step: SummaryStep.Night, buckets: NIGHTS }}
        series={[{ type: "line", name, unit: { unit: "/h", decimals: 1 }, data: [2, 3, 1] }]}
        option={{ yAxis: { type: "value" } }}
      />
    </HomeZoneProvider>
  );
  const screen = await render(chart("AHI"));
  const container = screen.getByRole("img").element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await screen.rerender(chart("Machine AHI"));

  while (echarts.getInstanceByDom(container)?.getOption() === undefined) {
    await new Promise(requestAnimationFrame);
  }

  // The theme turns animation off. A chart that drew before it got the theme would animate.
  expect(echarts.getInstanceByDom(container)?.getOption()).toMatchObject({ animation: false });
});

it("reports a click as the bucket under the pointer and the series nearest to it", async () => {
  const onSelect = vi.fn<(pick: ChartPick) => void>();
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="AHI on three synthetic nights"
        height={120}
        onSelect={onSelect}
        x={{ kind: "night", step: SummaryStep.Night, buckets: NIGHTS }}
        series={[
          { type: "line", name: "AHI", unit: { unit: "/h", decimals: 1 }, data: [2, 3, 1] },
          { type: "line", name: "CAI", unit: { unit: "/h", decimals: 1 }, data: [6, 8, 7] },
        ]}
        option={{ yAxis: { type: "value" } }}
      />
    </HomeZoneProvider>,
  );
  const container = screen.getByRole("img").element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();
  // Clicks a little below CAI's value on Nov 24 (the second night) and far above AHI's value.
  const pixel: unknown = echarts
    .getInstanceByDom(container)
    ?.convertToPixel({ gridIndex: 0 }, ["2026-11-24", 7.5]);

  if (!Array.isArray(pixel) || typeof pixel[0] !== "number" || typeof pixel[1] !== "number") {
    throw new TypeError("expected ECharts to convert the point to a pixel");
  }

  await screen.getByRole("img").click({ position: { x: pixel[0], y: pixel[1] } });

  expect(onSelect).toHaveBeenCalledWith({ x: "2026-11-24", seriesIndex: 1 });
});

it("reports the clicked heatmap cell and ignores a click where a cell is missing", async () => {
  const onCellClick = vi.fn<(cell: ChartCell) => void>();
  const rows = NIGHTS.map(String);
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <Chart
        aria-label="Events per hour on three synthetic nights"
        height={120}
        x={{ kind: "hour", hours: [2, 3], step: SummaryStep.Night, buckets: NIGHTS }}
        // The night of Nov 25 has no cells.
        series={[
          {
            type: "heatmap",
            name: "Events",
            unit: { unit: "", decimals: 0 },
            data: rows.slice(0, 2).flatMap((row) => ["2", "3"].map((hour) => [hour, row, 1])),
          },
        ]}
        option={{
          yAxis: { type: "category", data: rows, inverse: true },
          visualMap: { type: "continuous", show: false, dimension: 2, min: 0, max: 4 },
        }}
        onCellClick={onCellClick}
      />
    </HomeZoneProvider>,
  );
  const container = screen.getByRole("img");
  const instance = (): ReturnType<typeof echarts.getInstanceByDom> => {
    const element = container.element();

    return element instanceof HTMLElement ? echarts.getInstanceByDom(element) : undefined;
  };

  const click = async (cell: [string, string]): Promise<void> => {
    const pixel: unknown = instance()?.convertToPixel({ gridIndex: 0 }, cell);

    if (!Array.isArray(pixel)) {
      throw new TypeError("expected the chart to place the cell");
    }

    await container.click({ position: { x: Number(pixel[0]), y: Number(pixel[1]) } });
  };

  await expect.poll(() => instance()?.getOption()).toBeDefined();
  await click(["3", "2026-11-25"]);
  await click(["3", "2026-11-24"]);

  expect(onCellClick.mock.calls).toEqual([[{ x: "3", row: "2026-11-24" }]]);
});
