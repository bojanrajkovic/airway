import type { Meta, StoryObj } from "@storybook/react-vite";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { WaveformChart } from "../../src/waveform/WaveformChart.tsx";
import { DISCONNECTED, OVERVIEW, stretch, windowData } from "../../tests/support/waveform.ts";

const FIVE_MINUTES = stretch("03:12:00", "03:17:00");
const ACROSS_GAP = stretch("03:40:00", "04:10:00");
const WHOLE_NIGHT = stretch("00:40:00", "06:50:00");

const meta = {
  component: WaveformChart,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: {
    data: windowData(FIVE_MINUTES),
    range: FIVE_MINUTES,
    extent: WHOLE_NIGHT,
    segments: OVERVIEW.segments,
    disconnections: [],
    selection: null,
    onMove: () => undefined,
    onSelect: () => undefined,
  },
} satisfies Meta<typeof WaveformChart>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows five minutes with an apnea and a hypopnea. Flow and pressure have a range per bucket. */
export const Window: Story = {};

/** Shows a stretch across the gap between two recordings, where every line breaks and the chart shades the lanes. */
export const AcrossGap: Story = { args: { data: windowData(ACROSS_GAP), range: ACROSS_GAP } };

/** Shows diagonal lines behind the lanes during the disconnection, and an outline for the excluded apnea. */
export const Disconnected: Story = {
  args: {
    data: windowData(FIVE_MINUTES, 1200, DISCONNECTED),
    disconnections: DISCONNECTED.disconnections,
  },
};

/** Shows the whole night, where the disconnection and the excluded apnea are each a tick. */
export const DisconnectedNight: Story = {
  args: {
    data: windowData(WHOLE_NIGHT, 1200, DISCONNECTED),
    range: WHOLE_NIGHT,
    disconnections: DISCONNECTED.disconnections,
  },
};

/** Shows a box over the selected 40 seconds. */
export const Selection: Story = { args: { selection: stretch("03:13:30", "03:14:10") } };

/** Shows the whole night. Every signal has a range per bucket. */
export const WholeNight: Story = { args: { data: windowData(WHOLE_NIGHT), range: WHOLE_NIGHT } };

/** Shows ten seconds. Every signal has its raw samples. */
export const TenSeconds: Story = {
  args: {
    data: windowData(stretch("03:13:05", "03:13:15")),
    range: stretch("03:13:05", "03:13:15"),
  },
};
