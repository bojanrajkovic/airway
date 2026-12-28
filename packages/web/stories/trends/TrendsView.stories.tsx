import {
  SummaryStep,
  type NightRange,
  type SettingChange,
  type SummaryRange,
} from "@airway/contract/api/summary";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import type { MarkedNote } from "../../src/trends/markers.ts";
import { TrendsView, type TrendsViewProps } from "../../src/trends/TrendsView.tsx";
import { heatmapResult, type HourCount } from "../../tests/support/heatmap.ts";
import { rangeSummary, therapyFill } from "../../tests/support/summaries.ts";
import { withRouter } from "../support/router.tsx";

// Synthetic ranges of 13 weeks and 30 nights that end on Dec 1, 2026.
const WEEKS: SummaryRange = {
  step: SummaryStep.Week,
  from: Temporal.PlainDate.from("2026-09-03"),
  to: Temporal.PlainDate.from("2026-12-01"),
};
const NIGHTS: SummaryRange = {
  step: SummaryStep.Night,
  from: Temporal.PlainDate.from("2026-11-02"),
  to: Temporal.PlainDate.from("2026-12-01"),
};

const CHANGES: SettingChange[] = [
  {
    night: Temporal.PlainDate.from("2026-11-09"),
    setting: "EPR",
    oldValue: 3,
    newValue: 2,
  },
];
const NOTES: MarkedNote[] = [
  {
    firstNight: Temporal.PlainDate.from("2026-11-20"),
    body: "Sam fitted a new cushion",
  },
];

// `WEIGHTS[i]` scales the synthetic event count for hour `HOURS[i]`, so counts peak around 03:00.
const HOURS = [21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8];
const WEIGHTS = [0.2, 0.4, 0.7, 1, 1.4, 1.8, 1.9, 1.6, 1.1, 0.7, 0.4, 0.2];

/** Lists every night in `range`. */
const nightsOf = ({ from, to }: NightRange): Temporal.PlainDate[] =>
  Array.from({ length: from.until(to).days + 1 }, (_, index) => from.add({ days: index }));

/**
 * Returns the page's props for `range`. The buckets at the indexes in `gaps` have no summarized
 * nights. The nights at the indexes in `missing` weren't imported, so the heatmap leaves those
 * nights' rows blank.
 */
function props(
  range: SummaryRange,
  gaps: number[],
  missing: number[],
): Omit<TrendsViewProps, "onEventsChange"> {
  const fill = therapyFill(range.step);
  const nights = nightsOf(range);
  // Seeds the generator with a fixed value, so every screenshot shows the same counts.
  let seed = 11;
  const random = (): number => {
    seed = (seed * 16_807) % 2_147_483_647;

    return seed / 2_147_483_647;
  };

  const counts = nights.flatMap((night, index): HourCount[] =>
    missing.includes(index)
      ? []
      : HOURS.map((hour, column): HourCount => [
          night.toString(),
          hour,
          Math.floor(random() * (WEIGHTS[column] ?? 0) * 2.4),
        ]),
  );

  return {
    night: {
      night: range.to,
      lastNight: range.to,
      previous: {
        nights: 30,
        values: { usage: 467, ahi: 2.9, leak_p95: 12.6, mask_pressure_p95: 9.6 },
      },
      status: "recorded",
      adjustments: [],
      values: {
        usage: 432,
        ahi: 2.4,
        oai: 1.5,
        cai: 0.6,
        hi: 0.3,
        leak_p95: 14.2,
        mask_pressure_p95: 10.8,
        mask_pressure_p50: 9.4,
        sessions: 2,
        longest_stretch: 271,
      },
    },
    summary: rangeSummary(range, (start, index) =>
      gaps.includes(index) ? null : fill(start, index),
    ),
    settingsChanges: CHANGES,
    notes: NOTES,
    heatmap: heatmapResult(range, counts),
    importedNights: nights.filter((_, index) => !missing.includes(index)),
    state: { range, events: "all", night: null },
    imported: { first: range.from, last: range.to },
  };
}

const meta = {
  component: TrendsView,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: { ...props(WEEKS, [8], [57, 58, 59, 60]), onEventsChange: fn() },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <TrendsView {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof TrendsView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows 13 weeks with a settings change, a note, and a week without summarized nights. */
export const ByWeek: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Week" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(canvas.getByRole("link", { name: "Day" })).toHaveAttribute(
      "href",
      "/trends/night/2026-09-03/2026-12-01?events=all",
    );
  },
};

/** Shows 30 nights with a settings change, a note, and two nights without data. */
export const ByNight: Story = { args: props(NIGHTS, [12, 13], [12, 13]) };

/** Shows the page when last night's data hasn't arrived and the cutoff hasn't passed. */
export const LastNightPending: Story = {
  args: {
    night: {
      night: WEEKS.to,
      lastNight: WEEKS.to,
      previous: { nights: 30, values: {} },
      status: "pending",
    },
  },
};

/** Shows an earlier night, with the link back to last night. */
export const EarlierNight: Story = {
  args: {
    ...props(NIGHTS, [12, 13], [12, 13]),
    night: {
      ...props(NIGHTS, [], []).night,
      night: NIGHTS.to.subtract({ days: 9 }),
    },
    state: { range: NIGHTS, events: "all", night: NIGHTS.to.subtract({ days: 9 }) },
  },
};
