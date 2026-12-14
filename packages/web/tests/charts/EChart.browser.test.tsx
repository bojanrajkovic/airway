import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { commands } from "vitest/browser";
import { render } from "vitest-browser-react";
import { EChart } from "../../src/charts/EChart.tsx";
import { echarts, type ChartOption, type EChartsType } from "../../src/charts/echarts.ts";
import "../../src/styles/base.css";
import "../support/screenshots.ts";

afterEach(async () => {
  await commands.setColorScheme("light");
});

type Range = { min?: number; max?: number };
type Drawn = { xAxis: Range[]; yAxis: Range[]; series: { data: unknown[] }[] };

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
const UP_TO_5: ChartOption = { yAxis: { min: 0, max: 5 } };
const UP_TO_9: ChartOption = { yAxis: { min: 0, max: 9 } };

const chartOf = (option: ChartOption, ...merge: ChartOption[]): React.JSX.Element => (
  <EChart aria-label="A line" height={200} merge={merge} option={option} />
);

const ranges = (axes: Range[]): (number | undefined)[][] => axes.map(({ min, max }) => [min, max]);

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

it("merges every option in `merge` into the chart when the chart becomes ready", async () => {
  const chart = await readyChart(await render(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5)));

  expect(ranges(drawn(chart).xAxis)).toStrictEqual([[2, 8]]);
  expect(ranges(drawn(chart).yAxis)).toStrictEqual([[0, 5]]);
  expect(drawn(chart).series[0]?.data).toHaveLength(3);
});

it("merges only the option in `merge` that is a new object, without replacing the chart's option", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5));
  const chart = await readyChart(screen);
  const setOption = vi.spyOn(chart, "setOption");

  await screen.rerender(chartOf(THREE_POINTS, FROM_4_TO_6, UP_TO_5));

  expect(setOption).toHaveBeenCalledExactlyOnceWith(FROM_4_TO_6, { lazyUpdate: false });
  expect(ranges(drawn(chart).xAxis)).toStrictEqual([[4, 6]]);
  expect(ranges(drawn(chart).yAxis)).toStrictEqual([[0, 5]]);
  expect(drawn(chart).series[0]?.data).toHaveLength(3);
});

it("redraws the chart once when a render changes two options in `merge`", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5));
  const chart = await readyChart(screen);
  const setOption = vi.spyOn(chart, "setOption");

  await screen.rerender(chartOf(THREE_POINTS, FROM_4_TO_6, UP_TO_9));

  // ECharts redraws during the call with `lazyUpdate: false`, and that redraw includes the options
  // from the lazy calls before it.
  expect(setOption.mock.calls).toStrictEqual([
    [FROM_4_TO_6, { lazyUpdate: true }],
    [UP_TO_9, { lazyUpdate: false }],
  ]);
  expect(ranges(drawn(chart).xAxis)).toStrictEqual([[4, 6]]);
  expect(ranges(drawn(chart).yAxis)).toStrictEqual([[0, 9]]);
});

it("merges every option in `merge` again after a new `option` replaces the chart's option", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5));
  const chart = await readyChart(screen);

  await screen.rerender(chartOf(TWO_POINTS, FROM_2_TO_8, UP_TO_5));

  expect(drawn(chart).series[0]?.data).toHaveLength(2);
  expect(ranges(drawn(chart).xAxis)).toStrictEqual([[2, 8]]);
  expect(ranges(drawn(chart).yAxis)).toStrictEqual([[0, 5]]);
});

it("keeps the ranges from `merge` when the color scheme changes", async () => {
  const chart = await readyChart(await render(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5)));
  const setTheme = vi.spyOn(chart, "setTheme");

  await commands.setColorScheme("dark");
  await expect.poll(() => setTheme.mock.calls).toHaveLength(1);

  expect(ranges(drawn(chart).xAxis)).toStrictEqual([[2, 8]]);
  expect(ranges(drawn(chart).yAxis)).toStrictEqual([[0, 5]]);
});

it("skips `setOption` when a render passes the same `option` and the same options in `merge`", async () => {
  const screen = await render(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5));
  const chart = await readyChart(screen);
  const setOption = vi.spyOn(chart, "setOption");

  await screen.rerender(chartOf(THREE_POINTS, FROM_2_TO_8, UP_TO_5));

  expect(setOption).not.toHaveBeenCalled();
});

const HEATMAP: ChartOption = {
  xAxis: { type: "category", data: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] },
  yAxis: { type: "category", data: ["k", "l", "m", "n", "o", "p", "q", "r", "s", "t"] },
  visualMap: { type: "continuous", show: false, min: 0, max: 100 },
  series: [
    {
      type: "heatmap",
      data: Array.from({ length: 100 }, (_, cell) => [cell % 10, Math.floor(cell / 10), cell]),
    },
  ],
};

it("ends an unfinished heatmap paint when the chart unmounts", async () => {
  const errors: unknown[] = [];
  const record = (event: ErrorEvent): void => {
    errors.push(event.error);
  };

  window.addEventListener("error", record);
  onTestFinished(() => {
    window.removeEventListener("error", record);
  });

  // ECharts stops painting a heatmap's cells after 15 ms and paints the rest in later frames. The
  // mocked `Date.now` advances 20 ms on every call, so each frame paints one cell. If a frame
  // paints after the chart is disposed, it throws.
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 20));
  const screen = await render(chartOf(HEATMAP));
  await readyChart(screen);

  await screen.unmount();
  clock.mockRestore();
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);

  expect(errors).toStrictEqual([]);
});
