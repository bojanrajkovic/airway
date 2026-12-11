import { afterEach, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";
import { render } from "vitest-browser-react";
import { EChart } from "../../src/charts/EChart.tsx";
import { echarts, type ChartOption, type EChartsType } from "../../src/charts/echarts.ts";
import "../../src/styles/base.css";
import "../support/screenshots.ts";

afterEach(async () => {
  await commands.setColorScheme("light");
});

type Drawn = { xAxis: { min?: number; max?: number }[]; series: { data: unknown[] }[] };

const line = (points: [number, number][]): ChartOption => ({
  xAxis: { type: "value" },
  yAxis: { type: "value" },
  series: [{ type: "line", data: points }],
});

const THREE_POINTS = line([
  [0, 1],
  [5, 2],
  [10, 3],
]);
const TWO_POINTS = line([
  [0, 1],
  [10, 3],
]);
const FROM_2_TO_8: ChartOption = { xAxis: { min: 2, max: 8 } };
const FROM_4_TO_6: ChartOption = { xAxis: { min: 4, max: 6 } };

const chartOf = (option: ChartOption, merge: ChartOption): React.JSX.Element => (
  <EChart aria-label="A line" height={200} merge={merge} option={option} />
);

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
const drawn = (chart: EChartsType): Drawn => chart.getOption() as unknown as Drawn;

/** Waits for ECharts to draw the chart labeled "A line" and returns its ECharts instance. */
async function readyChart(screen: Awaited<ReturnType<typeof render>>): Promise<EChartsType> {
  const container = screen.getByRole("img", { name: "A line" }).element();

  if (!(container instanceof HTMLElement)) {
    throw new TypeError("expected the chart's container to be an HTML element");
  }

  await expect.poll(() => echarts.getInstanceByDom(container)?.getOption()).toBeDefined();

  const chart = echarts.getInstanceByDom(container);

  if (chart === undefined) {
    throw new TypeError("expected the container to have an ECharts instance");
  }

  return chart;
}

it("merges `merge` into the chart when the chart becomes ready", async () => {
  const chart = await readyChart(await render(chartOf(THREE_POINTS, FROM_2_TO_8)));

  expect(drawn(chart).xAxis.map(({ min, max }) => [min, max])).toStrictEqual([[2, 8]]);
  expect(drawn(chart).series[0]?.data).toHaveLength(3);
});

it("merges a new `merge` object without replacing the chart's option", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8));
  const chart = await readyChart(screen);
  const setOption = vi.spyOn(chart, "setOption");

  await screen.rerender(chartOf(THREE_POINTS, FROM_4_TO_6));

  expect(setOption).toHaveBeenCalledExactlyOnceWith(FROM_4_TO_6);
  expect(drawn(chart).xAxis.map(({ min, max }) => [min, max])).toStrictEqual([[4, 6]]);
  expect(drawn(chart).series[0]?.data).toHaveLength(3);
});

it("merges `merge` again after a new `option` replaces the chart's option", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8));
  const chart = await readyChart(screen);

  await screen.rerender(chartOf(TWO_POINTS, FROM_2_TO_8));

  expect(drawn(chart).series[0]?.data).toHaveLength(2);
  expect(drawn(chart).xAxis.map(({ min, max }) => [min, max])).toStrictEqual([[2, 8]]);
});

it("keeps the range from `merge` when the color scheme changes", async () => {
  const chart = await readyChart(await render(chartOf(THREE_POINTS, FROM_2_TO_8)));
  const setTheme = vi.spyOn(chart, "setTheme");

  await commands.setColorScheme("dark");
  await expect.poll(() => setTheme.mock.calls).toHaveLength(1);

  expect(drawn(chart).xAxis.map(({ min, max }) => [min, max])).toStrictEqual([[2, 8]]);
});

it("skips `setOption` when a render passes the same `option` and `merge`", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8));
  const chart = await readyChart(screen);
  const setOption = vi.spyOn(chart, "setOption");

  await screen.rerender(chartOf(THREE_POINTS, FROM_2_TO_8));

  expect(setOption).not.toHaveBeenCalled();
});
