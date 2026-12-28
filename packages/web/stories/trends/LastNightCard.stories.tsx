import { Adjustment, EventType } from "@airway/contract/derived/values";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen } from "storybook/test";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { LastNightCard } from "../../src/trends/LastNightCard.tsx";
import { withRouter } from "../support/router.tsx";

// A synthetic night, Dec 1, 2026, and its 15:00 deadline in New York the next day.
const NIGHT = Temporal.PlainDate.from("2026-12-01");
const DEADLINE = Temporal.Instant.from("2026-12-02T20:00:00Z");

const meta = {
  component: LastNightCard,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
    withRouter,
  ],
  args: {
    lastNight: {
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2026-12-02T12:42:00Z"),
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
  },
} satisfies Meta<typeof LastNightCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Arrived: Story = {};

// The machine scored unclassified apneas, so the AHI cell shows a fifth number.
export const Unclassified: Story = {
  args: {
    lastNight: {
      ...meta.args.lastNight,
      values: { ...meta.args.lastNight.values, ahi: 2.7, uai: 0.3 },
    },
  },
};

const ADJUSTED = {
  ...meta.args.lastNight,
  values: {
    ...meta.args.lastNight.values,
    ahi: 6,
    adjusted_ahi: 5.6,
    oai: 2.4,
    cai: 1,
    hi: 1.9,
    uai: 0.7,
  },
  adjustments: [
    {
      adjustment: Adjustment.HoseDisconnected,
      minutes: 4,
      events: [
        ["2026-12-02T06:12:00Z", 24] as const,
        ["2026-12-02T06:13:00Z", 31] as const,
        ["2026-12-02T09:40:00Z", 18] as const,
      ].map(([ts, seconds]) => ({
        ts: Temporal.Instant.from(ts),
        type: EventType.UnclassifiedApnea,
        duration: Temporal.Duration.from({ seconds }),
      })),
    },
  ],
};

/** The AHI figure shows both AHIs on a night with adjustments. */
export const Adjusted: Story = { args: { lastNight: ADJUSTED } };

/** The info button's popover, with the adjustment's events open. */
export const AdjustmentsOpen: Story = {
  args: { lastNight: ADJUSTED },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "How the AHI was adjusted" }));
    await userEvent.click(await screen.findByRole("button", { name: /Hose disconnected/v }));
    await expect(await screen.findByRole("link", { name: "1:12:00 AM EST" })).toHaveAttribute(
      "href",
      "/waveform/2026-12-01/2026-12-02T06%3A09%3A30Z/2026-12-02T06%3A14%3A30Z",
    );
  },
};

export const Pending: Story = {
  args: { lastNight: { night: NIGHT, status: "pending", deadline: DEADLINE } },
};

export const Missing: Story = {
  args: { lastNight: { night: NIGHT, status: "missing", deadline: DEADLINE } },
};

export const Unused: Story = { args: { lastNight: { night: NIGHT, status: "unused" } } };
