import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { echarts } from "../../src/charts/echarts.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { WaveformChart } from "../../src/waveform/WaveformChart.tsx";
import "../../src/styles/base.css";
import { stretch, windowData } from "../support/waveform.ts";

type Axis = { min: number; max: number; name?: string; axisLabel: { show: boolean } };
type Drawn = { grid: unknown[]; xAxis: Axis[]; yAxis: Axis[]; series: { data: unknown[] }[] };

const RANGE = stretch("03:12:00", "03:17:00");

/** Renders the chart for `RANGE` and returns the option that ECharts drew. */
async function drawn(): Promise<Drawn> {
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

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
  return echarts.getInstanceByDom(container)?.getOption() as unknown as Drawn;
}

it("draws a lane per signal over one time axis, with time labels on the last lane only", async () => {
  const { grid, xAxis, yAxis, series } = await drawn();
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
