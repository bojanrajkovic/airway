import type { Meta, StoryObj } from "@storybook/react-vite";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { LastNightCard } from "../../src/trends/LastNightCard.tsx";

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
  ],
  args: {
    lastNight: {
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2026-12-02T12:42:00Z"),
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

export const Pending: Story = {
  args: { lastNight: { night: NIGHT, status: "pending", deadline: DEADLINE } },
};

export const Missing: Story = {
  args: { lastNight: { night: NIGHT, status: "missing", deadline: DEADLINE } },
};

export const Unused: Story = { args: { lastNight: { night: NIGHT, status: "unused" } } };
