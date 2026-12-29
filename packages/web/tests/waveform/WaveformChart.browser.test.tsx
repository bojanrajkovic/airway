import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { echarts, type EChartsType } from "../../src/charts/echarts.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import type { TimeRange } from "../../src/waveform/extent.ts";
import type { WaveformData } from "../../src/waveform/model.ts";
import { WaveformChart } from "../../src/waveform/WaveformChart.tsx";
import "../../src/styles/base.css";
import { at, DISCONNECTED, OVERVIEW, stretch, windowData } from "../support/waveform.ts";

type Axis = { min: number; max: number; name?: string; axisLabel: { show: boolean } };
type Drawn = { grid: unknown[]; xAxis: Axis[]; yAxis: Axis[]; series: { data: unknown[] }[] };
type Rendered = {
  container: HTMLElement;
  chart: EChartsType;
  onMove: ReturnType<typeof vi.fn<(range: TimeRange) => void>>;
  onSelect: ReturnType<typeof vi.fn<(selection: TimeRange | null) => void>>;
  show: (range: TimeRange, data?: WaveformData) => Promise<void>;
};

const RANGE = stretch("03:12:00", "03:17:00");
const EXTENT = stretch("00:40:00", "06:50:00");
const DATA = windowData(RANGE);
// Only the last lane's time axis shows its labels. The event band's axis comes after the lanes'.
const LABELS_SHOWN = [false, false, false, true, false];

/**
 * Renders the chart for `RANGE` and waits for ECharts to draw it. Returns the chart's container,
 * its ECharts instance, the `onMove` and `onSelect` mocks, and `show`, which renders the chart
 * again with another stretch. `show` passes the signals for `RANGE` unless the caller passes other signals.
 */
async function renderChart(): Promise<Rendered> {
  const onMove = vi.fn<(range: TimeRange) => void>();
  const onSelect = vi.fn<(selection: TimeRange | null) => void>();
  const chartOn = (range: TimeRange, data = DATA): React.JSX.Element => (
    <HomeZoneProvider value="America/New_York">
      <WaveformChart
        data={data}
        disconnections={DISCONNECTED.disconnections}
        extent={EXTENT}
        onMove={onMove}
        onSelect={onSelect}
        range={range}
        segments={OVERVIEW.segments}
        selection={null}
      />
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
    onSelect,
    show: async (range, data) => {
      await screen.rerender(chartOn(range, data));
    },
  };
}

it("draws the event band and a lane per signal over one time axis, with time labels on the last lane only", async () => {
  const { chart } = await renderChart();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
  const { grid, xAxis, yAxis, series } = chart.getOption() as unknown as Drawn;
  const { from, to } = RANGE;

  // The band's grid, axes, and series come after the lanes'.
  expect(grid).toHaveLength(5);
  expect(xAxis.map(({ min, max }) => [min, max])).toStrictEqual(
    Array.from({ length: 5 }, () => [from.epochMilliseconds, to.epochMilliseconds]),
  );
  expect(xAxis.map(({ axisLabel }) => axisLabel.show)).toStrictEqual(LABELS_SHOWN);
  expect(yAxis.slice(0, 4).map(({ name, min, max }) => [name, min, max])).toStrictEqual([
    ["Flow · L/min · 25 Hz", -60, 60],
    ["Pressure · cmH2O · 25 Hz", 4, 20],
    ["Leak · L/min · every 2 s", 0, 40],
    ["Flow limitation · every 2 s", 0, 1],
  ]);
  // Flow and pressure have two points for each bucket of six samples, and leak and flow limitation
  // have a point every 2 s. The band has the window's two events.
  expect(series.map(({ data }) => data.length)).toStrictEqual([2500, 2500, 150, 150, 2]);
  expect(series[4]?.data).toStrictEqual([
    [at("03:13:10").epochMilliseconds, at("03:13:24").epochMilliseconds],
    [at("03:15:30").epochMilliseconds, at("03:15:30").epochMilliseconds],
  ]);
});

type BandRect = InstanceType<typeof echarts.graphic.Rect>;

/** Returns the rectangles that the chart drew in the event band, in the events' order. */
function bandRects(chart: EChartsType): BandRect[] {
  return chart
    .getZr()
    .storage.getDisplayList()
    .flatMap((element) => (element instanceof echarts.graphic.Rect ? [element] : []))
    .filter(({ shape }) => shape.y < 1 && [7, 13, 14].includes(shape.height));
}

it("draws a rectangle in the band for each event, in the event type's color", async () => {
  const { container, chart } = await renderChart();
  const { width } = container.getBoundingClientRect();
  const token = (name: string): string =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const band = bandRects(chart);

  expect(band).toHaveLength(2);

  const [apnea, hypopnea] = band;

  // The window is 300 s long. The obstructive apnea starts 70 s into it and lasts 14 s.
  expect(apnea?.shape.x).toBeCloseTo((70 / 300) * width, 0);
  expect(apnea?.shape.width).toBeCloseTo((14 / 300) * width, 0);
  expect(apnea?.style.fill).toBe(token("--color-event-obstructive"));
  // The hypopnea has no duration, so its rectangle is 2 pixels wide.
  expect(hypopnea?.shape.x).toBeCloseTo((210 / 300) * width, 0);
  expect(hypopnea?.shape.width).toBe(2);
  expect(hypopnea?.style.fill).toBe(token("--color-event-hypopnea"));
});

it("outlines an excluded event in the band, and marks the disconnection behind the lanes", async () => {
  const { container, chart, show } = await renderChart();
  const token = getComputedStyle(document.documentElement)
    .getPropertyValue("--color-event-obstructive")
    .trim();

  await show(RANGE, windowData(RANGE, 1200, DISCONNECTED));

  const [apnea, hypopnea] = bandRects(chart);
  expect(apnea?.style).toMatchObject({ fill: "none", stroke: token });
  expect(hypopnea?.style.fill).not.toBe("none");

  // The window is 300 s long. The disconnection starts 60 s into it and lasts 40 s.
  const chartBox = container.getBoundingClientRect();
  const boxes = [...(container.parentElement?.children ?? [])]
    .filter((element) => element !== container)
    .map((element) => element.getBoundingClientRect());
  expect(boxes).toHaveLength(1);
  expect(boxes[0]?.left).toBeCloseTo(chartBox.left + (60 / 300) * chartBox.width, 0);
  expect(boxes[0]?.width).toBeCloseTo((40 / 300) * chartBox.width, 0);
});

it("draws an excluded event as a half-height tick when an outline doesn't fit", async () => {
  const { chart, show } = await renderChart();

  await show(EXTENT, windowData(EXTENT, 1200, DISCONNECTED));

  // On the whole night, both events are 2 pixels wide.
  expect(bandRects(chart).map(({ shape }) => [shape.width, shape.height])).toStrictEqual([
    [2, 7],
    [2, 14],
  ]);
});

it("labels an event's rectangle with the type's name or abbreviation, whichever fits", async () => {
  const { chart, show } = await renderChart();
  const labels = (): (string | undefined)[] =>
    bandRects(chart).map((rect) => rect.getTextContent().style.text);

  // The hypopnea's rectangle is 2 pixels wide, which is too narrow for a label.
  expect(labels()[1]).toBe("");

  // The obstructive apnea lasts 14 s, which is about an eighth of two minutes and a third of
  // 40 seconds. Each width fits its label with room to spare in any font.
  const twoMinutes = stretch("03:12:30", "03:14:30");

  await show(twoMinutes, windowData(twoMinutes));

  expect(labels()).toStrictEqual(["OA"]);

  const fortySeconds = stretch("03:13:00", "03:13:40");

  await show(fortySeconds, windowData(fortySeconds));

  expect(labels()).toStrictEqual(["Obstructive apnea"]);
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
    /Obstructive apnea14 sHose disconnected.+Flow.+ L\/minPressure.+ cmH2OLeak\d+ L\/minFlow limitation0\.00$/v,
  );
});

it("shows the hovered time in the tooltip over the band, and lists an event only when the hovered time is inside the event", async () => {
  const { container, chart } = await renderChart();
  const hoverBand = (time: string): void => {
    const [x = 0] = chart.convertToPixel({ xAxisIndex: 4, yAxisIndex: 4 }, [
      at(time).epochMilliseconds,
      0.5,
    ]);

    chart.dispatchAction({ type: "showTip", x, y: 7 });
  };

  // 03:14:30 is a minute after the obstructive apnea ends and a minute before the hypopnea.
  hoverBand("03:14:30");

  await expect.poll(() => container.textContent).toMatch(/^3:14:(?:29|30|31) AM EST/v);
  expect(container.textContent).toMatch(/AM ESTFlow/v);

  hoverBand("03:13:18");

  await expect.poll(() => container.textContent).toContain("Obstructive apnea14 s");
  expect(container.textContent).toMatch(/^3:13:1\d AM EST/v);
});

it("moves the time axes to another stretch without setting the lanes' points again", async () => {
  const { container, chart, show } = await renderChart();
  const setOption = vi.spyOn(chart, "setOption");
  const { from, to } = stretch("03:13:00", "03:16:00");

  await show({ from, to });

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ECharts types its drawn option loosely
  const { xAxis, series } = chart.getOption() as unknown as Drawn;

  expect(xAxis.map(({ min, max }) => [min, max])).toStrictEqual(
    Array.from({ length: 5 }, () => [from.epochMilliseconds, to.epochMilliseconds]),
  );
  expect(xAxis.map(({ axisLabel }) => axisLabel.show)).toStrictEqual(LABELS_SHOWN);
  expect(series.map(({ data }) => data.length)).toStrictEqual([2500, 2500, 150, 150, 2]);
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
  expect(series.slice(2, 4).map(({ data }) => data.length)).toStrictEqual([300, 300]);
  expect(xAxis.map(({ min, max }) => [min, max])).toStrictEqual(
    Array.from({ length: 5 }, () => [
      tenMinutes.from.epochMilliseconds,
      tenMinutes.to.epochMilliseconds,
    ]),
  );
  expect(yAxis.slice(0, 4).map(({ name }) => name)).toStrictEqual([
    "Flow · L/min · 25 Hz",
    "Pressure · cmH2O · 25 Hz",
    "Leak · L/min · every 2 s",
    "Flow limitation · every 2 s",
  ]);
  expect(grid).toHaveLength(5);
  // The chart merges the option from `buildSignalsOption` and then the option from
  // `buildTimeOption`. ECharts redraws once, during the last call.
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
 * Presses a finger at the lanes' middle, moves it left by a tenth of the lanes' width in two
 * steps, and lifts it.
 */
function dragLeft(container: HTMLElement): void {
  const { left, top, width } = container.getBoundingClientRect();
  const pointer = (type: string, x: number): PointerEvent =>
    new PointerEvent(type, {
      pointerId: 7,
      pointerType: "touch",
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

  dragLeft(container);

  const moved = onMove.mock.lastCall?.[0] ?? RANGE;
  const shift = moved.from.epochMilliseconds - RANGE.from.epochMilliseconds;

  // A tenth of five minutes is 30 s. The drag starts after the finger has moved 3 pixels, so the
  // window moves a little less.
  expect(moved.to.epochMilliseconds - moved.from.epochMilliseconds).toBe(300_000);
  expect(shift).toBeGreaterThan(25_000);
  expect(shift).toBeLessThanOrEqual(30_000);
});

it("selects the dragged time range when the mouse drags left, and leaves the window unchanged", async () => {
  const { container, onMove, onSelect } = await renderChart();
  const { width } = container.getBoundingClientRect();

  // The stretch is 300 s long, so the drag runs from 225 s to 75 s after the stretch's start.
  await userEvent.dragAndDrop(container, container, {
    sourcePosition: { x: width * 0.75, y: 100 },
    targetPosition: { x: width * 0.25, y: 100 },
  });

  expect(onMove).not.toHaveBeenCalled();
  expect(onSelect.mock.lastCall).toStrictEqual([stretch("03:13:15", "03:15:45")]);
});

it("clears the selection when the mouse moves less than 3 pixels during a press", async () => {
  const { container, onSelect } = await renderChart();
  const { width } = container.getBoundingClientRect();

  // On a chart this wide, 2 pixels cover more than a second of the stretch.
  await userEvent.dragAndDrop(container, container, {
    sourcePosition: { x: width / 2, y: 100 },
    targetPosition: { x: width / 2 + 2, y: 100 },
  });

  expect(onSelect).toHaveBeenCalled();
  expect(onSelect.mock.lastCall).toStrictEqual([null]);
});

it("clears the selection when the mouse clicks without a drag", async () => {
  const { container, onSelect } = await renderChart();

  await userEvent.click(container);

  expect(onSelect.mock.calls).toStrictEqual([[null]]);
});
