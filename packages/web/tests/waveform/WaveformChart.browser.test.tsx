import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { echarts, type EChartsType } from "../../src/charts/echarts.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { WaveformChart } from "../../src/waveform/WaveformChart.tsx";
import "../../src/styles/base.css";
import { at, stretch, windowData } from "../support/waveform.ts";

type Axis = { min: number; max: number; name?: string; axisLabel: { show: boolean } };
type Drawn = { grid: unknown[]; xAxis: Axis[]; yAxis: Axis[]; series: { data: unknown[] }[] };
type Rendered = { container: HTMLElement; chart: EChartsType };

const RANGE = stretch("03:12:00", "03:17:00");

/**
 * Renders the chart for `RANGE`, waits for ECharts to draw it, and returns the chart's container
 * and ECharts instance.
 */
async function renderChart(): Promise<Rendered> {
  const screen = await render(
    <HomeZoneProvider value="America/New_York">
      <WaveformChart data={windowData(RANGE)} range={RANGE} />
    </HomeZoneProvider>,
  );
  const container = screen
    .getByRole("img", {
      name: "Flow, pressure, leak, and flow limitation, 3:12:00 AM – 3:17:00 AM EST",
    })
    .element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();

  const chart = echarts.getInstanceByDom(container);

  if (chart === undefined) {
    throw new TypeError("expected the container to have an ECharts instance");
  }

  return { container, chart };
}

it("draws a lane per signal over one time axis, with time labels on the last lane only", async () => {
  const { chart } = await renderChart();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
  const { grid, xAxis, yAxis, series } = chart.getOption() as unknown as Drawn;
  const { from, to } = RANGE;

  expect(grid).toHaveLength(4);
  expect(xAxis.map(({ min, max }) => [min, max])).toStrictEqual(
    Array.from({ length: 4 }, () => [from.epochMilliseconds, to.epochMilliseconds]),
  );
  expect(xAxis.map(({ axisLabel }) => axisLabel.show)).toStrictEqual([false, false, false, true]);
  expect(yAxis.map(({ name, min, max }) => [name, min, max])).toStrictEqual([
    ["Flow · L/min · 25 Hz", -60, 60],
    ["Pressure · cmH2O · 25 Hz", 4, 20],
    ["Leak · L/min · every 2 s", 0, 40],
    ["Flow limitation · every 2 s", 0, 1],
  ]);
  // Flow and pressure have two points for each bucket of six samples, and leak and flow limitation
  // have a point every 2 s.
  expect(series.map(({ data }) => data.length)).toStrictEqual([2500, 2500, 150, 150]);
});

it("shows the hovered time, the event at that time, and every lane's value in the tooltip", async () => {
  const { container, chart } = await renderChart();
  // A point in the leak lane, 8 s into the obstructive apnea that starts at 03:13:10.
  const [x, y] = chart.convertToPixel({ xAxisIndex: 2, yAxisIndex: 2 }, [
    at("03:13:18").epochMilliseconds,
    20,
  ]);

  chart.dispatchAction({ type: "showTip", x, y });

  await expect.poll(() => container.textContent).toContain("Obstructive apnea");
  expect(container.textContent).toMatch(/^3:13:1\d AM EST/v);
  expect(container.textContent).toMatch(
    /Obstructive apnea14 sFlow.+ L\/minPressure.+ cmH2OLeak\d+ L\/minFlow limitation0\.00$/v,
  );
});
