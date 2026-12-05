import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { Results } from "../../src/explore/Results.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import {
  eventsByHour,
  eventsByType,
  queryResult,
  querySpec,
  STORY_MARKERS,
  STORY_NIGHTS,
  weeks,
} from "../../tests/support/results.ts";

const ZONE = "America/New_York";
const RAN_AT = Temporal.Instant.from("2026-12-03T02:14Z");
const byType = eventsByType();
const byHour = eventsByHour();
const [obstructive] = byType.result.groups;

if (obstructive === undefined) {
  throw new Error("the story's result has no groups");
}

const meta = {
  component: Results,
  decorators: [
    (Story) => (
      <HomeZoneProvider value={ZONE}>
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: {
    ...byType,
    ranAt: RAN_AT,
    allGroups: [427, 19.8],
    markers: [],
    selection: null,
    onSelect: fn(),
  },
} satisfies Meta<typeof Results>;

export default meta;

type Story = StoryObj<typeof meta>;

/** COUNT and P95(duration) of events by type, by week, with the "All groups" row. */
export const TwoCalculations: Story = {};

/** The same query with a settings change and a note marked on their weeks. */
export const WithMarkers: Story = { args: { markers: STORY_MARKERS } };

/** The same query after a click on the obstructive apneas' point in the week of Nov 23. */
export const SelectedBucket: Story = {
  args: {
    markers: STORY_MARKERS,
    selection: {
      group: obstructive,
      bucket: Temporal.PlainDate.from("2026-11-23"),
    },
  },
};

const countByType = querySpec({
  v: 1,
  dataset: "events",
  nights: { from: "2026-09-04", to: "2026-12-02" },
  breakdowns: ["type"],
  granularity: "week",
});

/** COUNT of events by type, by week. */
export const OneCalculationWithBreakdown: Story = {
  args: {
    spec: countByType,
    result: queryResult(countByType, {
      nights: STORY_NIGHTS,
      buckets: weeks(STORY_NIGHTS.from, STORY_NIGHTS.to),
      groups: [
        { breakdowns: ["obstructive_apnea"], totals: [318], values: (_, i) => [20 + (i % 5)] },
        { breakdowns: ["hypopnea"], totals: [140], values: (_, i) => [9 + (i % 3)] },
        { breakdowns: ["arousal"], totals: [41], values: (_, i) => [2 + (i % 4)] },
      ],
    }),
    allGroups: [499],
  },
};

/** COUNT of events by hour of night: the charts draw ten of twelve groups, and the table lists all twelve. */
export const MoreThanTenGroups: Story = { args: { ...byHour, allGroups: [846] } };

const noStep = querySpec({
  v: 1,
  dataset: "events",
  nights: { from: "2026-09-04", to: "2026-12-02" },
  calculations: [{ op: "COUNT" }, { op: "P95", column: "duration" }],
  breakdowns: ["type"],
});

/** COUNT and P95(duration) of events by type with no step, which shows the table without charts. */
export const NoStep: Story = {
  args: {
    spec: noStep,
    result: queryResult(noStep, {
      nights: STORY_NIGHTS,
      groups: byType.result.groups.map(({ breakdowns, totals }) => ({
        breakdowns,
        totals,
        values: () => null,
      })),
    }),
  },
};

/** More groups matched than the limit of 12, so the server left the rest out. */
export const Truncated: Story = {
  args: {
    spec: { ...byHour.spec, limit: 12 },
    result: { ...byHour.result, truncated: true },
    allGroups: null,
  },
};

const sessions = querySpec({
  v: 1,
  dataset: "events",
  nights: { from: "2026-09-04", to: "2026-12-02" },
  breakdowns: ["night", "session"],
  limit: 1000,
});

/** 270 groups: the table shows the first 200 and a button that shows the other 70. */
export const MoreThan200Rows: Story = {
  args: {
    spec: sessions,
    result: queryResult(sessions, {
      nights: STORY_NIGHTS,
      groups: Array.from({ length: 270 }, (_, index) => ({
        breakdowns: [STORY_NIGHTS.from.add({ days: Math.floor(index / 3) }), (index % 3) + 1],
        totals: [(index * 7) % 23],
        values: () => null,
      })),
    }),
    allGroups: [3105],
  },
  play: async ({ canvas, userEvent }) => {
    // The header row, 200 group rows, and the "All groups" row.
    await expect(canvas.getAllByRole("row")).toHaveLength(202);
    await userEvent.click(canvas.getByRole("button", { name: "Show 70 more" }));
    await expect(canvas.getAllByRole("row")).toHaveLength(272);
    await expect(canvas.queryByRole("button", { name: /^Show/v })).toBeNull();
  },
};
