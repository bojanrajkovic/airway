import { SummaryStep } from "@airway/contract/api/summary";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { Card, CardContent } from "@/components/ui/card";
import { Chart } from "../../src/charts/Chart.tsx";
import { echarts } from "../../src/charts/echarts.ts";
import type { Marker } from "../../src/charts/markers.ts";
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
// A settings change and two notes. Two of them fall in the same week, and all three in the same
// month.
const MARKERS: Marker[] = [
  { kind: "settings", night: Temporal.PlainDate.from("2026-11-12"), label: "EPR 3 → 2" },
  { kind: "note", night: Temporal.PlainDate.from("2026-11-14"), label: "Sam fitted a new cushion" },
  { kind: "note", night: Temporal.PlainDate.from("2026-11-19"), label: "Robin had a cold" },
];
const WEEKS = Array.from({ length: 13 }, (_, index) =>
  Temporal.PlainDate.from("2026-09-07").add({ weeks: index }),
);
const MONTHS = Array.from({ length: 6 }, (_, index) =>
  Temporal.PlainDate.from("2026-06-01").add({ months: index }),
);

const meta = {
  component: Chart,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Card>
          <CardContent>
            <Story />
          </CardContent>
        </Card>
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
    x: { kind: "hour", hours: HOURS, nights: NIGHTS },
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
        // Each cell's value contains its hour and night as strings, because the tooltip shows them.
        data: NIGHTS.flatMap((night, row) =>
          HOURS.map((hour, column) => [
            String(hour),
            night.toString(),
            Math.max(0, 4 - Math.abs(column - 6) - (row % 3)),
          ]),
        ),
      },
    ],
  },
};

/**
 * A dotted line marks the instant when clocks fall back. The line is in the left half of the
 * axis, so its "Clocks change" text starts at the line.
 */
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

// The spring-forward night in New York, from noon EST on Mar 7 to noon EDT on Mar 8.
const SPRING_FORWARD = {
  from: Temporal.Instant.from("2026-03-07T17:00Z"),
  to: Temporal.Instant.from("2026-03-08T16:00Z"),
};

/**
 * A dotted line marks the instant when clocks spring forward. The line is in the right half of
 * the axis, so its "Clocks change" text ends at the line.
 */
export const SpringForwardNight: Story = {
  args: {
    "aria-label":
      "Mask pressure between 9 and 11 cmH₂O from noon EST on Mar 7 to noon EDT on Mar 8, on the night that clocks spring forward. Synthetic data.",
    x: { kind: "instant", ...SPRING_FORWARD },
    series: [
      {
        type: "line",
        name: "Pressure",
        unit: { unit: "cmH₂O", decimals: 1 },
        data: pressure(SPRING_FORWARD),
      },
    ],
  },
};

// Two nights in New York, from noon on Nov 23 to noon on Nov 25.
const TWO_NIGHTS = {
  from: Temporal.Instant.from("2026-11-23T17:00Z"),
  to: Temporal.Instant.from("2026-11-25T17:00Z"),
};

/** An axis that covers more than one night labels each tick at midnight with its date. */
export const TwoNights: Story = {
  args: {
    "aria-label":
      "Mask pressure between 9 and 11 cmH₂O from noon on Nov 23 to noon on Nov 25. Synthetic data.",
    x: { kind: "instant", ...TWO_NIGHTS },
    series: [
      {
        type: "line",
        name: "Pressure",
        unit: { unit: "cmH₂O", decimals: 1 },
        data: pressure(TWO_NIGHTS),
      },
    ],
  },
};

/** Across thirteen weekly points, the axis has a tick at every 28th midnight and labels each tick with its date. */
export const ThirteenWeeks: Story = {
  args: {
    "aria-label": "AHI per week, Sep 7 to Nov 30, between 1.2 and 3.6. Synthetic data.",
    x: {
      kind: "instant",
      from: Temporal.Instant.from("2026-09-07T04:00Z"),
      to: Temporal.Instant.from("2026-11-30T05:00Z"),
    },
    series: [
      {
        type: "line",
        name: "AHI",
        unit: { unit: "/h", decimals: 1 },
        data: WEEKS.map((week, index) => [
          week.toZonedDateTime("America/New_York").epochMilliseconds,
          wave(2.4, 1.2, 0)[index] ?? null,
        ]),
      },
    ],
  },
};

/** Returns a play function that opens the tooltip on the `dataIndex` point of the first series. */
const openTooltip =
  (dataIndex: number, text: string): NonNullable<Story["play"]> =>
  async ({ canvas }) => {
    const chart = canvas.getByRole("img");
    const showTip = (): void => {
      echarts
        .getInstanceByDom(chart)
        ?.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex });
    };

    // ECharts builds the chart after the first render, so the story dispatches `showTip` until the
    // tooltip appears.
    await waitFor(async () => {
      showTip();
      await expect(chart).toHaveTextContent(text);
    });
    // When the color scheme changes, `Chart` redraws and ECharts closes the tooltip, so the story
    // reopens it for each screenshot. The story uses `setTimeout` to wait for the redraw.
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      setTimeout(showTip);
    });
  };

export const Tooltip: Story = { ...TwoSeries, play: openTooltip(4, "Leak, recomputed") };

export const HeatmapTooltip: Story = { ...Heatmap, play: openTooltip(16, "Wed, Nov 11") };

export const MarkersByNight: Story = {
  args: {
    "aria-label":
      "AHI per night, Nov 10 to Nov 23. A diamond marks a settings change on Nov 12, and triangles mark notes on Nov 14 and Nov 19. Synthetic data.",
    x: { kind: "night", step: SummaryStep.Night, buckets: NIGHTS, markers: MARKERS },
  },
};

export const MarkersByWeek: Story = {
  args: {
    "aria-label":
      "AHI per week, Sep 7 to Dec 6. A diamond and a triangle mark the week of Nov 9, and a triangle marks the week of Nov 16. Synthetic data.",
    x: { kind: "night", step: SummaryStep.Week, buckets: WEEKS, markers: MARKERS },
    series: [
      {
        type: "line",
        name: "AHI",
        unit: { unit: "/h", decimals: 1 },
        data: WEEKS.map((_, index) => Math.round((2.4 + Math.sin(index / 2)) * 10) / 10),
      },
    ],
  },
};

export const MarkersByMonth: Story = {
  args: {
    "aria-label":
      "AHI per month, June to November. A diamond and a triangle mark November. Synthetic data.",
    x: { kind: "night", step: SummaryStep.Month, buckets: MONTHS, markers: MARKERS },
    series: [
      {
        type: "line",
        name: "AHI",
        unit: { unit: "/h", decimals: 1 },
        data: [3.1, 2.8, 2.6, 2.9, 2.2, 1.9],
      },
    ],
  },
};

export const MarkerTooltip: Story = {
  ...MarkersByWeek,
  play: openTooltip(9, "Sam fitted a new cushion"),
};
