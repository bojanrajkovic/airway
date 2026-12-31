import { SummaryStep, type NightRange, type SummaryRange } from "@airway/contract/api/summary";
import { EventType } from "@airway/contract/derived/values";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { getHeatmapRange } from "../../src/trends/heatmap.ts";
import { HeatmapTile } from "../../src/trends/HeatmapTile.tsx";
import {
  groupCounts,
  heatmapResult,
  withoutDetails,
  type HourCount,
} from "../../tests/support/heatmap.ts";
import { rangeSummary } from "../../tests/support/summaries.ts";
import { withRouter } from "../support/router.tsx";

// These synthetic ranges all end on Dec 1, 2026. `WEEKS` covers 90 nights, `NIGHTS` covers 14,
// `LONG` covers 400, and `MONTHS` covers three years.
const WEEKS: SummaryRange = {
  step: SummaryStep.Week,
  from: Temporal.PlainDate.from("2026-09-03"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
const NIGHTS: SummaryRange = {
  step: SummaryStep.Night,
  from: Temporal.PlainDate.from("2026-11-18"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
const LONG: SummaryRange = {
  step: SummaryStep.Night,
  from: Temporal.PlainDate.from("2025-10-28"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
const MONTHS: SummaryRange = {
  step: SummaryStep.Month,
  from: Temporal.PlainDate.from("2023-12-02"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
// Each list has the indexes of one week's nights, counted from the first night of `WEEKS`.
// `BLANK_WEEK` starts on Sep 21, and `QUIET_WEEK` starts on Oct 5.
const BLANK_WEEK = [18, 19, 20, 21, 22, 23, 24];
const QUIET_WEEK = [32, 33, 34, 35, 36, 37, 38];
// Weights the synthetic events per hour so they peak around 03:00. There's one weight for each
// hour in `HOURS`.
const WEIGHTS = [0.2, 0.4, 0.7, 1, 1.4, 1.8, 1.9, 1.6, 1.1, 0.7, 0.4, 0.2];
const HOURS = [21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8];
// Scales the weights for each event type.
const SCALE: Record<HeatmapEvents, number> = {
  all: 2.4,
  [EventType.ObstructiveApnea]: 1.2,
  [EventType.CentralApnea]: 0.6,
  [EventType.Hypopnea]: 1,
  [EventType.UnclassifiedApnea]: 0.3,
};

/** Lists every night in `range`. */
function nightsOf({ from, to }: NightRange): Temporal.PlainDate[] {
  return Array.from({ length: from.until(to).days + 1 }, (_, index) => from.add({ days: index }));
}

/**
 * Returns the tile's props for `events` on a page that shows `range`. `missing` and `quiet` list
 * nights by index, counted from the heatmap's first night. The `missing` nights have no detail
 * files, so the tile's means leave them out, and a row with only missing nights is blank. The
 * `quiet` nights have detail files and no events.
 */
function props(events: HeatmapEvents, range: SummaryRange, missing: number[], quiet: number[]) {
  const shown = getHeatmapRange(range);
  const nights = nightsOf(shown);
  // Seeds the generator with a fixed value, so every screenshot shows the same counts.
  let seed = 11;
  const random = (): number => {
    seed = (seed * 16_807) % 2_147_483_647;

    return seed / 2_147_483_647;
  };

  const counts = nights.flatMap((night, index): HourCount[] =>
    missing.includes(index) || quiet.includes(index)
      ? []
      : HOURS.flatMap((hour, column): HourCount[] => {
          const count = Math.floor(random() * (WEIGHTS[column] ?? 0) * SCALE[events]);

          return count === 0 ? [] : [[night.toString(), hour, count]];
        }),
  );

  return {
    summary: withoutDetails(
      rangeSummary(range, () => ({ values: {}, samplePercentiles: null })),
      nights.filter((_, index) => missing.includes(index)),
    ),
    result: heatmapResult(shown, groupCounts(range.step, counts)),
    night: null,
    events,
  };
}

const meta = {
  component: HeatmapTile,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
    withRouter,
  ],
  args: { ...props("all", WEEKS, BLANK_WEEK, QUIET_WEEK), onEventsChange: fn() },
} satisfies Meta<typeof HeatmapTile>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows 14 weeks. The week of Sep 21 has no detail files, and the week of Oct 5 has no events. */
export const AllEvents: Story = {};

export const ObstructiveApnea: Story = {
  args: props(EventType.ObstructiveApnea, WEEKS, BLANK_WEEK, QUIET_WEEK),
};

export const CentralApnea: Story = {
  args: props(EventType.CentralApnea, WEEKS, BLANK_WEEK, QUIET_WEEK),
};

/** Shows 14 nights at the night step. Nov 22 has no detail files, and Nov 25 has no events. */
export const FourteenNights: Story = { args: props("all", NIGHTS, [4], [7]) };

export const NoEvents: Story = { args: props("all", NIGHTS, [4], [...nightsOf(NIGHTS).keys()]) };

/** Shows the latest 365 nights of a 400-night range, with "latest 365 nights" in the top row. */
export const LongRange: Story = { args: props("all", LONG, [200], [100]) };

/** Shows three years by month. Each row label includes the year. */
export const ByMonth: Story = { args: props("all", MONTHS, [], []) };

/** Opens the event-type picker. Picking a type redraws the tile in that type's color. */
export const PickingAType: Story = {
  render: function Render(args) {
    const [events, setEvents] = useState(args.events);

    return (
      <HeatmapTile
        {...args}
        {...props(events, WEEKS, BLANK_WEEK, QUIET_WEEK)}
        onEventsChange={setEvents}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("combobox", { name: /Event type/v }));
    // The popover fades in, so the story waits until the list shows.
    await waitFor(async () => {
      await expect(within(document.body).getByRole("listbox")).toBeVisible();
    });
  },
};
