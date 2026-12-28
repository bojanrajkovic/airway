import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { History, type HistoryProps } from "../../src/explore/History.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { historyEntries } from "../../tests/support/history.ts";

const args: HistoryProps = {
  entries: historyEntries(),
  onOpen: fn(),
  onOlder: fn(),
  loadingOlder: false,
};

const meta = {
  component: History,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args,
} satisfies Meta<typeof History>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Four runs by Sam, Alex, and Sam's agent, with an "Older runs" button. */
export const Runs: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: /COUNT, P95\(duration\) of events by type/v }),
    );
    await expect(args.onOpen).toHaveBeenCalledWith("k3m9x2pq7a");
  },
};

/** The last page of the history, where the "Older runs" button is hidden. */
export const OldestPage: Story = { args: { onOlder: null } };

/** The history before anyone has run a query. */
export const Empty: Story = { args: { entries: [], onOlder: null } };
