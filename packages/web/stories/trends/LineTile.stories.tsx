import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Marker } from "../../src/charts/markers.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { LineTile } from "../../src/trends/LineTile.tsx";
import { buildTileSpec } from "../../src/trends/tiles.ts";
import { nightsMetric, rangeSummary, therapyFill } from "../../tests/support/summaries.ts";
import { withRouter } from "../support/router.tsx";

// Synthetic ranges of 30 nights, 13 weeks, and 6 months that end on Dec 1, 2026.
const RANGES = {
  night: {
    step: SummaryStep.Night,
    from: Temporal.PlainDate.from("2026-11-02"),
    to: Temporal.PlainDate.from("2026-12-01"),
  },
  week: {
    step: SummaryStep.Week,
    from: Temporal.PlainDate.from("2026-09-03"),
    to: Temporal.PlainDate.from("2026-12-01"),
  },
  month: {
    step: SummaryStep.Month,
    from: Temporal.PlainDate.from("2026-06-04"),
    to: Temporal.PlainDate.from("2026-12-01"),
  },
} satisfies Record<string, SummaryRange>;

const summary = (range: SummaryRange, gaps: number[] = []): ReturnType<typeof rangeSummary> => {
  const fill = therapyFill(range.step);

  return rangeSummary(range, (start, index) => (gaps.includes(index) ? null : fill(start, index)));
};

const MARKERS: Marker[] = [
  { kind: "settings", night: Temporal.PlainDate.from("2026-09-08"), label: "EPR 3 → 2" },
  { kind: "note", night: Temporal.PlainDate.from("2026-10-14"), label: "Sam fitted a new cushion" },
];

const meta = {
  component: LineTile,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
    withRouter,
  ],
  args: {
    title: "AHI",
    metric: nightsMetric("ahi"),
    adjusted: null,
    summary: summary(RANGES.week),
    spec: buildTileSpec("ahi", RANGES.week),
    markers: [],
  },
} satisfies Meta<typeof LineTile>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AhiByWeek: Story = {};
export const AhiByNight: Story = { args: { summary: summary(RANGES.night) } };
export const AhiByMonth: Story = { args: { summary: summary(RANGES.month) } };

/** The dashed line is the adjusted AHI. */
export const AdjustedAhiByWeek: Story = { args: { adjusted: nightsMetric("adjusted_ahi") } };

export const UsageByWeek: Story = { args: { title: "Usage", metric: nightsMetric("usage") } };
export const UsageByNight: Story = {
  args: { title: "Usage", metric: nightsMetric("usage"), summary: summary(RANGES.night) },
};

export const SessionsByWeek: Story = {
  args: { title: "Sessions per night", metric: nightsMetric("sessions") },
};
export const SessionsByNight: Story = {
  args: {
    title: "Sessions per night",
    metric: nightsMetric("sessions"),
    summary: summary(RANGES.night),
  },
};

export const LongestStretchByWeek: Story = {
  args: { title: "Longest unbroken stretch", metric: nightsMetric("longest_stretch") },
};
export const LongestStretchByMonth: Story = {
  args: {
    title: "Longest unbroken stretch",
    metric: nightsMetric("longest_stretch"),
    summary: summary(RANGES.month),
  },
};

/** Three weeks, including the latest, have 0 summarized nights, so the line breaks at each one. */
export const WithGaps: Story = { args: { summary: summary(RANGES.week, [7, 8, 13]) } };

/** Marks a settings change and a note on the weeks they fall in. */
export const WithMarkers: Story = { args: { markers: MARKERS } };
