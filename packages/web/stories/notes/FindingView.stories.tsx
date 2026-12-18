import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { FindingView } from "../../src/notes/FindingView.tsx";
import { GROUPS_SNAPSHOT, NIGHTS_SNAPSHOT } from "../../tests/support/findings.ts";
import { FINDING_NOTE } from "../../tests/support/notes.ts";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: FindingView,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: {
    note: FINDING_NOTE,
    shortCode: "0123456789",
    snapshot: GROUPS_SNAPSHOT,
    outdated: false,
    markers: [],
    markersError: null,
    busy: false,
    onDelete: fn(),
    onRestore: fn(),
  },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <FindingView {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof FindingView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows a finding whose snapshot is a list of groups, with bars in the table. */
export const Groups: Story = {};

/** Shows a finding over four nights whose snapshot has one row per night, with line charts. */
export const Nights: Story = {
  args: {
    note: {
      ...FINDING_NOTE,
      firstNight: Temporal.PlainDate.from("2026-11-28"),
      lastNight: Temporal.PlainDate.from("2026-12-01"),
    },
    snapshot: NIGHTS_SNAPSHOT,
  },
};

/** Shows a finding whose snapshot ran under an earlier `derived_version`. */
export const Outdated: Story = { args: { outdated: true } };

/** Shows a deleted finding, with its explorer link, its copy button, and its snapshot. */
export const Deleted: Story = {
  args: { note: { ...FINDING_NOTE, deletedAt: Temporal.Instant.from("2026-12-03T15:00:00Z") } },
};
