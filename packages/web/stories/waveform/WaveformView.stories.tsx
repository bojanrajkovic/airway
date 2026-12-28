import type { Meta, StoryObj } from "@storybook/react-vite";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { WaveformView } from "../../src/waveform/WaveformView.tsx";
import { HttpError } from "../../src/api/errors.ts";
import { DISCONNECTED, OVERVIEW, stretch, windowData } from "../../tests/support/waveform.ts";
import { withRouter } from "../support/router.tsx";

const RANGE = stretch("03:12:00", "03:17:00");
const GAP_RANGE = stretch("03:40:00", "04:10:00");

const meta = {
  component: WaveformView,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: {
    overview: OVERVIEW,
    range: RANGE,
    settled: RANGE,
    signals: { data: windowData(RANGE), error: null, isFetching: false },
    onRetry: () => undefined,
    onMove: () => undefined,
  },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <WaveformView {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof WaveformView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows five minutes inside the night's second session. */
export const Window: Story = {};

/** Shows a stretch that crosses the gap between two recordings. */
export const AcrossGap: Story = {
  args: {
    range: GAP_RANGE,
    settled: GAP_RANGE,
    signals: { data: windowData(GAP_RANGE), error: null, isFetching: false },
  },
};

/** Shows a stretch with a disconnection and the apnea that it excludes. */
export const Disconnected: Story = {
  args: {
    overview: DISCONNECTED,
    signals: { data: windowData(RANGE, 1200, DISCONNECTED), error: null, isFetching: false },
  },
};

/** Shows the viewer before the night's recordings arrive. */
export const Loading: Story = {
  args: { signals: { data: undefined, error: null, isFetching: true } },
};

/** Shows a load that failed because a recording file changed after the import. */
export const FileChanged: Story = {
  args: {
    signals: { data: undefined, error: new HttpError(412, "HTTP 412"), isFetching: false },
  },
};

/** Shows a night without sessions or recordings. */
export const NoRecordings: Story = {
  args: { overview: { ...OVERVIEW, sessions: [], segments: [] } },
};
