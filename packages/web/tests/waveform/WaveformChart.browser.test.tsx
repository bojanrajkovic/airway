import type { WaveformData } from "@airway/contract/api/waveform";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { echarts, type EChartsType } from "../../src/charts/echarts.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { WaveformChart } from "../../src/waveform/WaveformChart.tsx";
import "../../src/styles/base.css";
import { at, stretch, windowData } from "../support/waveform.ts";

type Axis = { min: number; max: number; name?: string; axisLabel: { show: boolean } };
type Drawn = { grid: unknown[]; xAxis: Axis[]; yAxis: Axis[]; series: { data: unknown[] }[] };
type Rendered = {
  container: HTMLElement;
  chart: EChartsType;
  onMove: ReturnType<typeof vi.fn<(range: TimeRange) => void>>;
  show: (range: TimeRange, data?: WaveformData) => Promise<void>;
};

const RANGE = stretch("03:12:00", "03:17:00");
const EXTENT = stretch("00:40:00", "06:50:00");
const DATA = windowData(RANGE);

/**
 * Renders the chart for `RANGE` and waits for ECharts to draw it. Returns the chart's container,
 * its ECharts instance, the `onMove` mock, and `show`, which renders the chart again with another
 * stretch. `show` passes the signals for `RANGE` unless the caller passes other signals.
 */
async function renderChart(): Promise<Rendered> {
  const onMove = vi.fn<(range: TimeRange) => void>();
  const chartOn = (range: TimeRange, data = DATA): React.JSX.Element => (
    <HomeZoneProvider value="America/New_York">
      <WaveformChart data={data} extent={EXTENT} onMove={onMove} range={range} />
    </HomeZoneProvider>
  );
  const screen = await render(chartOn(RANGE));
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

  return {
    container,
    chart,
    onMove,
    show: async (range, data) => {
      await screen.rerender(chartOn(range, data));
    },
  };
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

it("moves the time axes to another stretch without setting the lanes' points again", async () => {
  const { container, chart, show } = await renderChart();
  const setOption = vi.spyOn(chart, "setOption");
  const { from, to } = stretch("03:13:00", "03:16:00");

  await show({ from, to });

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
  const { xAxis, series } = chart.getOption() as unknown as Drawn;

  expect(xAxis.map(({ min, max }) => [min, max])).toStrictEqual(
    Array.from({ length: 4 }, () => [from.epochMilliseconds, to.epochMilliseconds]),
  );
  expect(xAxis.map(({ axisLabel }) => axisLabel.show)).toStrictEqual([false, false, false, true]);
  expect(series.map(({ data }) => data.length)).toStrictEqual([2500, 2500, 150, 150]);
  expect(setOption).toHaveBeenCalledOnce();
  expect(setOption.mock.lastCall?.[0]).not.toHaveProperty("series");
  expect(container.getAttribute("aria-label")).toBe(
    "Flow, pressure, leak, and flow limitation, 3:13:00 AM – 3:16:00 AM EST",
  );
});

it("sets the points for another window's signals without building the lanes again", async () => {
  const { chart, show } = await renderChart();
  const setOption = vi.spyOn(chart, "setOption");
  const tenMinutes = stretch("03:10:00", "03:20:00");

  await show(tenMinutes, windowData(tenMinutes));

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
  const { grid, xAxis, yAxis, series } = chart.getOption() as unknown as Drawn;

  // Leak and flow limitation have a point every 2 s, so ten minutes have twice the points of five.
  expect(series.slice(2).map(({ data }) => data.length)).toStrictEqual([300, 300]);
  expect(xAxis.map(({ min, max }) => [min, max])).toStrictEqual(
    Array.from({ length: 4 }, () => [
      tenMinutes.from.epochMilliseconds,
      tenMinutes.to.epochMilliseconds,
    ]),
  );
  expect(yAxis.map(({ name }) => name)).toStrictEqual([
    "Flow · L/min · 25 Hz",
    "Pressure · cmH2O · 25 Hz",
    "Leak · L/min · every 2 s",
    "Flow limitation · every 2 s",
  ]);
  expect(grid).toHaveLength(4);
  // The chart merges the option from `signalsOption` and then the option from `timeOption`.
  // ECharts redraws once, during the last call.
  expect(
    setOption.mock.calls.map(([option, settings]) => [Object.keys(option), settings]),
  ).toStrictEqual([
    [["yAxis", "series"], { lazyUpdate: true }],
    [["tooltip", "xAxis"], { lazyUpdate: false }],
  ]);
});

it("shows the tooltip for an event after the chart moves to another stretch", async () => {
  const { container, chart, show } = await renderChart();

  await show(stretch("03:13:00", "03:16:00"));

  const [x, y] = chart.convertToPixel({ xAxisIndex: 2, yAxisIndex: 2 }, [
    at("03:13:18").epochMilliseconds,
    20,
  ]);

  chart.dispatchAction({ type: "showTip", x, y });

  await expect.poll(() => container.textContent).toContain("Obstructive apnea14 s");
  expect(container.textContent).toMatch(/^3:13:1\d AM EST/v);
});

it("zooms around the pointer for a wheel event and prevents the page's scroll", async () => {
  const { container, onMove } = await renderChart();
  const { left, top, width } = container.getBoundingClientRect();
  // The pointer is about a quarter of the way across the lanes, rounded because a wheel event's
  // position is in whole pixels.
  const clientX = Math.round(left + width / 4);
  const share = (clientX - left) / width;
  const wheel = new WheelEvent("wheel", {
    deltaY: -100,
    clientX,
    clientY: top + 10,
    bubbles: true,
    cancelable: true,
  });

  container.dispatchEvent(wheel);

  expect(wheel.defaultPrevented).toBe(true);
  expect(onMove).toHaveBeenCalledOnce();

  const moved = onMove.mock.lastCall?.[0] ?? RANGE;
  const length = moved.to.epochMilliseconds - moved.from.epochMilliseconds;

  expect(length / 300_000).toBeCloseTo(Math.exp(-0.2), 3);
  // The time under the pointer is the same before and after the zoom.
  expect(moved.from.epochMilliseconds + share * length).toBeCloseTo(
    RANGE.from.epochMilliseconds + share * 300_000,
    -1,
  );
});

/**
 * Presses a pointer of `pointerType` at the lanes' middle, moves it left by a tenth of the lanes'
 * width in two steps, and lifts it.
 */
function dragLeft(container: HTMLElement, pointerType: "touch" | "mouse"): void {
  const { left, top, width } = container.getBoundingClientRect();
  const pointer = (type: string, x: number): PointerEvent =>
    new PointerEvent(type, {
      pointerId: 7,
      pointerType,
      isPrimary: true,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: left + x,
      clientY: top + 100,
      bubbles: true,
      cancelable: true,
    });

  container.dispatchEvent(pointer("pointerdown", width / 2));
  container.dispatchEvent(pointer("pointermove", width * 0.45));
  container.dispatchEvent(pointer("pointermove", width * 0.4));
  container.dispatchEvent(pointer("pointerup", width * 0.4));
}

it("pans later by the dragged share of the width when a finger drags left", async () => {
  const { container, onMove } = await renderChart();

  dragLeft(container, "touch");

  const moved = onMove.mock.lastCall?.[0] ?? RANGE;
  const shift = moved.from.epochMilliseconds - RANGE.from.epochMilliseconds;

  // A tenth of five minutes is 30 s. The drag starts after the finger has moved 3 pixels, so the
  // window moves a little less.
  expect(moved.to.epochMilliseconds - moved.from.epochMilliseconds).toBe(300_000);
  expect(shift).toBeGreaterThan(25_000);
  expect(shift).toBeLessThanOrEqual(30_000);
});

it("ignores a mouse drag", async () => {
  const { container, onMove } = await renderChart();

  dragLeft(container, "mouse");

  expect(onMove).not.toHaveBeenCalled();
});
