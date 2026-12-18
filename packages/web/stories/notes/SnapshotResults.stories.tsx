import type { Meta, StoryObj } from "@storybook/react-vite";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { SnapshotResults } from "../../src/notes/SnapshotResults.tsx";
import {
  GROUPS_SNAPSHOT,
  HOURS_BY_TYPE_SNAPSHOT,
  NIGHTS_SNAPSHOT,
} from "../../tests/support/findings.ts";

const meta = {
  component: SnapshotResults,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
  ],
  args: { snapshot: GROUPS_SNAPSHOT, outdated: false, markers: [] },
} satisfies Meta<typeof SnapshotResults>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows a snapshot of groups, with a bar in each calculation's cells. */
export const Groups: Story = {};

/**
 * Shows a snapshot with one row per night. `SnapshotResults` renders a line chart for each
 * calculation above the table.
 */
export const Nights: Story = { args: { snapshot: NIGHTS_SNAPSHOT } };

/** Shows a snapshot with one row per night, whose charts mark a settings change and a note. */
export const Markers: Story = {
  args: {
    snapshot: NIGHTS_SNAPSHOT,
    markers: [
      { kind: "settings", night: Temporal.PlainDate.from("2026-11-29"), label: "EPR 3 → 2" },
      { kind: "note", night: Temporal.PlainDate.from("2026-11-30"), label: "New cushion" },
    ],
  },
};

/** Shows a snapshot with two rows per hour. `SnapshotResults` renders only the table. */
export const HoursByType: Story = { args: { snapshot: HOURS_BY_TYPE_SNAPSHOT } };

/** Shows an outdated snapshot, with the "Outdated." banner under the header. */
export const Outdated: Story = { args: { outdated: true } };

/**
 * Shows a snapshot that stores only the first rows of its query's result, with the "Truncated."
 * banner.
 */
export const Truncated: Story = {
  args: {
    snapshot: { ...GROUPS_SNAPSHOT, result: { ...GROUPS_SNAPSHOT.result, truncated: true } },
  },
};
