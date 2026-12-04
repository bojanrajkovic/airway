import type { Meta, StoryObj } from "@storybook/react-vite";
import { Chart } from "../../src/charts/Chart.tsx";

// Labels for fourteen synthetic nights. `wave` returns a sine wave of values across them, so each
// line curves.
const NIGHTS = Array.from({ length: 14 }, (_, index) => `Nov ${String(index + 10)}`);
const wave = (base: number, swing: number, phase: number): number[] =>
  NIGHTS.map((_, index) => Math.round((base + swing * Math.sin(index / 2 + phase)) * 10) / 10);
const HOURS = [21, 22, 23, 0, 1, 2, 3, 4, 5, 6].map(
  (hour) => `${String(hour).padStart(2, "0")}:00`,
);

const meta = {
  component: Chart,
  args: {
    "aria-label": "AHI per night, Nov 10 to Nov 23, between 1.2 and 3.6. Synthetic data.",
    height: 160,
    option: {
      xAxis: { type: "category", data: NIGHTS },
      yAxis: { type: "value" },
      tooltip: { trigger: "axis" },
    },
    series: [{ type: "line", name: "AHI", data: wave(2.4, 1.2, 0) }],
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
      { type: "line", name: "Leak", data: wave(14, 4, 0) },
      { type: "line", name: "Leak, recomputed", data: wave(13, 4, 0.4) },
    ],
  },
};

export const Heatmap: Story = {
  args: {
    "aria-label":
      "Events per hour of night, one row per night, Nov 10 to Nov 23. The busiest hour is 03:00. Synthetic data.",
    height: 240,
    option: {
      xAxis: { type: "category", data: HOURS },
      yAxis: { type: "category", data: NIGHTS, inverse: true },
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
        data: NIGHTS.flatMap((_, night) =>
          HOURS.map((_, hour) => [hour, night, Math.max(0, 4 - Math.abs(hour - 6) - (night % 3))]),
        ),
      },
    ],
  },
};
