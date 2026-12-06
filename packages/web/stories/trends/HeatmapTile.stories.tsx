import type { NightRange } from "@airway/contract/api/summary";
import { EventType } from "@airway/contract/derived/values";
import type { HeatmapEvents } from "@airway/contract/query/heatmap";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { heatmapRange } from "../../src/trends/heatmap.ts";
import { HeatmapTile, type HeatmapTileProps } from "../../src/trends/HeatmapTile.tsx";
import { heatmapResult, type HourCount } from "../../tests/support/heatmap.ts";
import { withRouter } from "../support/router.tsx";

// Synthetic ranges of 90, 14, and 400 nights that end on Dec 1, 2026.
const WEEKS: NightRange = {
  from: Temporal.PlainDate.from("2026-09-03"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
const NIGHTS: NightRange = {
  from: Temporal.PlainDate.from("2026-11-18"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
const LONG: NightRange = {
  from: Temporal.PlainDate.from("2025-10-28"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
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
 * Returns the tile's props for `events` on a page that shows `range`. The tile leaves the nights at
 * `missing` blank, because they weren't imported. The nights at `quiet` were imported with no
 * events, so the tile draws them as zeros. Both lists count from the heatmap's first night.
 */
function props(
  events: HeatmapEvents,
  range: NightRange,
  missing: number[],
  quiet: number[],
): Omit<HeatmapTileProps, "onEventsChange"> {
  const shown = heatmapRange(range);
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
    range,
    result: heatmapResult(shown, counts),
    importedNights: nights.filter((_, index) => !missing.includes(index)),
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
  args: { ...props("all", WEEKS, [20, 21, 55], [10, 40]), onEventsChange: fn() },
} satisfies Meta<typeof HeatmapTile>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows three blank nights that weren't imported and two imported nights with no events. */
export const AllEvents: Story = {};

export const ObstructiveApnea: Story = {
  args: props(EventType.ObstructiveApnea, WEEKS, [20, 21, 55], [10, 40]),
};

export const CentralApnea: Story = { args: props(EventType.CentralApnea, WEEKS, [20], [10]) };

/** Shows fourteen nights, as the night step does. Nov 22 wasn't imported, and Nov 25 has no events. */
export const FourteenNights: Story = { args: props("all", NIGHTS, [4], [7]) };

export const NoEvents: Story = { args: props("all", NIGHTS, [4], [...nightsOf(NIGHTS).keys()]) };

/** Shows the latest 365 nights of a 400-night range, with "latest 365 nights" in the top row. */
export const LongRange: Story = { args: props("all", LONG, [200], [100]) };

/** Opens the event-type picker. Picking a type redraws the tile in that type's color. */
export const PickingAType: Story = {
  render: function Render(args) {
    const [events, setEvents] = useState(args.events);

    return (
      <HeatmapTile
        {...args}
        {...props(events, WEEKS, [20, 21, 55], [10, 40])}
        onEventsChange={setEvents}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: /Event type/v }));
    // The popover fades in, so the story waits until the list shows.
    await waitFor(async () => {
      await expect(within(document.body).getByRole("listbox")).toBeVisible();
    });
  },
};
