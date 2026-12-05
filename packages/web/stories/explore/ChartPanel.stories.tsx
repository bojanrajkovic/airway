import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { ChartPanel, type ChartPanelProps } from "../../src/explore/ChartPanel.tsx";
import { chartSeries } from "../../src/explore/chartSeries.ts";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import {
  eventsByHour,
  eventsByType,
  queryResult,
  querySpec,
  STORY_NIGHTS,
  weeks,
  type SpecResult,
} from "../../tests/support/results.ts";

const ZONE = "America/New_York";

/** Returns the panel's props for a synthetic result. */
function props({ spec, result }: SpecResult): ChartPanelProps {
  const chart = chartSeries(result, spec, ZONE);

  if (chart === null) {
    throw new Error("the story's result has no series");
  }

  return {
    chart,
    spec,
    breakdowns: result.columns.filter(({ key }) => key.startsWith("b")),
    describedBy: "results-table",
    markers: [],
    active: null,
    selection: null,
    onSelect: fn(),
  };
}

const meta = {
  component: ChartPanel,
  decorators: [
    (Story) => (
      <HomeZoneProvider value={ZONE}>
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: props(eventsByType()),
} satisfies Meta<typeof ChartPanel>;

export default meta;

type Story = StoryObj<typeof meta>;

/** COUNT and P95(duration) of events by type, by week. Each type has its event color. */
export const ByType: Story = {};

/**
 * COUNT of events by hour of night. ChartPanel draws lines for the top ten of twelve groups, in the
 * series colors.
 */
export const MoreThanTenGroups: Story = { args: props(eventsByHour()) };

/**
 * The same groups while the twelfth group, 20:00, is active. Each chart adds the 20:00 line as a
 * dashed line and fades the other lines.
 */
export const UnchartedGroupActive: Story = { args: { ...props(eventsByHour()), active: 12 } };

/**
 * The COUNT chart after a keyboard user focuses it and presses Right twice and Down once. The chart
 * marks the pending selection, and the line above it names the bucket and group.
 */
export const KeyboardSelection: Story = {
  play: async ({ canvas, userEvent }) => {
    const [count] = canvas.getAllByRole("application");
    count?.focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowDown}");
    await expect(canvas.getByText("Selected: Sep 7 – Sep 13 · Central apnea")).toBeInTheDocument();
  },
};

const countAndLast = querySpec({
  v: 1,
  dataset: "events",
  nights: { from: "2026-09-04", to: "2026-12-02" },
  calculations: [{ op: "COUNT" }, { op: "MAX", column: "ts" }],
  granularity: "week",
});

/**
 * COUNT and MAX(ts) without breakdowns. MAX(ts) returns a time, so ChartPanel shows a line of text
 * in place of its chart.
 */
export const CalculationThatGivesATime: Story = {
  args: props({
    spec: countAndLast,
    result: queryResult(countAndLast, {
      nights: STORY_NIGHTS,
      buckets: weeks(STORY_NIGHTS.from, STORY_NIGHTS.to),
      groups: [
        {
          breakdowns: [],
          totals: [427, Temporal.Instant.from("2026-12-02T10:14Z")],
          values: (_, index) => [30 + (index % 4) * 3, null],
        },
      ],
    }),
  }),
};

const oneNight = querySpec({
  v: 1,
  dataset: "events",
  nights: { from: "2026-11-30", to: "2026-11-30" },
  calculations: [{ op: "COUNT" }],
  granularity: "15m",
});
// Events in six quarter hours of one night. Both neighbors of the 02:30 quarter hour are empty, so
// ChartPanel draws it as a dot.
const QUARTERS = ["04:00", "04:15", "04:30", "07:30", "09:00", "09:15"].map((time) =>
  Temporal.Instant.from(`2026-12-01T${time}Z`),
);

/** COUNT of events in 15-minute buckets on one night, on a time axis from noon to noon. */
export const ByQuarterHour: Story = {
  args: props({
    spec: oneNight,
    result: queryResult(oneNight, {
      nights: {
        from: Temporal.PlainDate.from("2026-11-30"),
        to: Temporal.PlainDate.from("2026-11-30"),
      },
      buckets: QUARTERS,
      groups: [{ breakdowns: [], totals: [14], values: (_, index) => [index + 1] }],
    }),
  }),
};

/**
 * The same night with a settings change, which the chart marks on the first quarter hour of the
 * night that has data.
 */
export const ByQuarterHourWithMarker: Story = {
  args: {
    ...ByQuarterHour.args,
    markers: [
      { kind: "settings", night: Temporal.PlainDate.from("2026-11-30"), label: "EPR 3 → 2" },
    ],
  },
};
