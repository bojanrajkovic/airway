import type { Meta, StoryObj } from "@storybook/react-vite";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { OverviewStrip } from "../../src/waveform/OverviewStrip.tsx";
import { OVERVIEW, stretch } from "../../tests/support/waveform.ts";

const WHOLE_NIGHT = stretch("00:40:00", "06:50:00");

const meta = {
  component: OverviewStrip,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: {
    overview: OVERVIEW,
    extent: WHOLE_NIGHT,
    range: stretch("03:12:00", "03:17:00"),
    onMove: () => undefined,
  },
} satisfies Meta<typeof OverviewStrip>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows five minutes of the night's second session. */
export const Window: Story = {};

/** Shows a ten-second stretch, so the box is at its smallest width. */
export const TenSeconds: Story = { args: { range: stretch("03:13:05", "03:13:15") } };

/** Shows the whole night, so the box covers the strip. */
export const WholeNight: Story = { args: { range: WHOLE_NIGHT } };
