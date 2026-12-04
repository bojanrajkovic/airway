import { SummaryStep } from "@airway/contract/api/summary";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { Chart } from "../../src/charts/Chart.tsx";
import { echarts } from "../../src/charts/echarts.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";

// Fourteen synthetic nights. `wave` returns a sine wave of values across them, so each line curves.
const NIGHTS = Array.from({ length: 14 }, (_, index) =>
  Temporal.PlainDate.from("2026-11-10").add({ days: index }),
);
const wave = (base: number, swing: number, phase: number): number[] =>
  NIGHTS.map((_, index) => Math.round((base + swing * Math.sin(index / 2 + phase)) * 10) / 10);
const HOURS = [21, 22, 23, 0, 1, 2, 3, 4, 5, 6];
// The fall-back night in New York, from 00:00 EDT to 04:00 EST.
const FALL_BACK = {
  from: Temporal.Instant.from("2026-11-01T04:00Z"),
  to: Temporal.Instant.from("2026-11-01T09:00Z"),
};
// An ordinary night in New York, from 22:00 to 06:00 EST.
const ORDINARY = {
  from: Temporal.Instant.from("2026-11-24T03:00Z"),
  to: Temporal.Instant.from("2026-11-24T11:00Z"),
};
/** Returns a pressure reading every five minutes from `from` to `to`. */
const pressure = ({ from, to }: typeof FALL_BACK): number[][] =>
  Array.from({ length: from.until(to).total("minutes") / 5 + 1 }, (_, index) => [
    from.add({ minutes: index * 5 }).epochMilliseconds,
    Math.round((10 + Math.sin(index / 6)) * 10) / 10,
  ]);

const meta = {
  component: Chart,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: {
    "aria-label": "AHI per night, Nov 10 to Nov 23, between 1.2 and 3.6. Synthetic data.",
    height: 160,
    x: { kind: "night", step: SummaryStep.Night, buckets: NIGHTS },
    option: { yAxis: { type: "value" } },
    series: [
      { type: "line", name: "AHI", unit: { unit: "/h", decimals: 1 }, data: wave(2.4, 1.2, 0) },
    ],
  },
} satisfies Meta<typeof Chart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const OneSeries: Story = {};

export const TwoSeries: Story = {
  args: {
    "aria-label":
      "Leak per night, Nov 10 to Nov 23. A solid line shows the leak the machine reports, and a dashed line shows the leak recomputed from 2 s samples. Synthetic data.",
    series: [
      { type: "line", name: "Leak", unit: { unit: "L/min", decimals: 1 }, data: wave(14, 4, 0) },
      {
        type: "line",
        name: "Leak, recomputed",
        unit: { unit: "L/min", decimals: 1 },
        data: wave(13, 4, 0.4),
      },
    ],
  },
};

export const Heatmap: Story = {
  args: {
    "aria-label":
      "Events per hour of night, one row per night, Nov 10 to Nov 23. The busiest hour is 03:00. Synthetic data.",
    height: 240,
    x: { kind: "hour", hours: HOURS },
    option: {
      yAxis: { type: "category", data: NIGHTS.map(String), inverse: true },
      // ECharts colors these five pieces with the five colors of the `all` heatmap ramp: 0, 1, 2,
      // 3, and 4 or more events.
      visualMap: {
        type: "piecewise",
        show: false,
        dimension: 2,
        pieces: [{ value: 0 }, { value: 1 }, { value: 2 }, { value: 3 }, { gte: 4 }],
      },
    },
    series: [
      {
        type: "heatmap",
        name: "Events",
        unit: { unit: "events", decimals: 0 },
        data: NIGHTS.flatMap((_, night) =>
          HOURS.map((_, hour) => [hour, night, Math.max(0, 4 - Math.abs(hour - 6) - (night % 3))]),
        ),
      },
    ],
  },
};

export const FallBackNight: Story = {
  args: {
    "aria-label":
      "Mask pressure between 9 and 11 cmH₂O from 00:00 EDT to 04:00 EST, on the night that clocks fall back. The axis shows 01:00 twice. Synthetic data.",
    x: { kind: "instant", ...FALL_BACK },
    series: [
      {
        type: "line",
        name: "Pressure",
        unit: { unit: "cmH₂O", decimals: 1 },
        data: pressure(FALL_BACK),
      },
    ],
  },
};

export const OrdinaryNight: Story = {
  args: {
    "aria-label": "Mask pressure between 9 and 11 cmH₂O from 22:00 to 06:00 EST. Synthetic data.",
    x: { kind: "instant", ...ORDINARY },
    series: [
      {
        type: "line",
        name: "Pressure",
        unit: { unit: "cmH₂O", decimals: 1 },
        data: pressure(ORDINARY),
      },
    ],
  },
};

export const Tooltip: Story = {
  ...TwoSeries,
  play: async ({ canvas }) => {
    const chart = canvas.getByRole("img");
    const showTip = (): void => {
      echarts.getInstanceByDom(chart)?.dispatchAction({
        type: "showTip",
        seriesIndex: 0,
        dataIndex: 4,
      });
    };

    // ECharts builds the chart after the first render, so the story dispatches `showTip` until the
    // tooltip appears.
    await waitFor(async () => {
      showTip();
      await expect(chart).toHaveTextContent("Leak, recomputed");
    });
    // When the color scheme changes, `Chart` redraws and ECharts closes the tooltip, so the story
    // reopens it for each screenshot. The story uses `setTimeout` to wait for the redraw.
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      setTimeout(showTip);
    });
  },
};
