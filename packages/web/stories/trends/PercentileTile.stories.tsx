import { SummaryStep, type SummaryRange } from "@airway/contract/api/summary";
import { PercentileSignal } from "@airway/contract/derived/values";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { PercentileTile } from "../../src/trends/PercentileTile.tsx";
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

const summary = (range: SummaryRange): ReturnType<typeof rangeSummary> =>
  rangeSummary(range, therapyFill(range.step));

const LEAK = {
  title: "Leak P95",
  metric: nightsMetric("leak_p95"),
  signal: PercentileSignal.Leak,
  fitAxis: false,
};
const PRESSURE = {
  title: "Pressure P95",
  metric: nightsMetric("mask_pressure_p95"),
  signal: PercentileSignal.MaskPressure,
  fitAxis: true,
};

const meta = {
  component: PercentileTile,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
    withRouter,
  ],
  args: {
    ...LEAK,
    summary: summary(RANGES.week),
    spec: buildTileSpec("leak_p95", RANGES.week),
    markers: [],
  },
} satisfies Meta<typeof PercentileTile>;

export default meta;

type Story = StoryObj<typeof meta>;

export const LeakByNight: Story = { args: { summary: summary(RANGES.night) } };
export const LeakByWeek: Story = {};
export const LeakByMonth: Story = { args: { summary: summary(RANGES.month) } };
export const PressureByNight: Story = { args: { ...PRESSURE, summary: summary(RANGES.night) } };
export const PressureByWeek: Story = { args: PRESSURE };
export const PressureByMonth: Story = { args: { ...PRESSURE, summary: summary(RANGES.month) } };
