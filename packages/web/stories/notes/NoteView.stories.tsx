import type { Meta, StoryObj } from "@storybook/react-vite";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { NoteView } from "../../src/notes/NoteView.tsx";
import { ILLNESS_NOTE as ILLNESS } from "../../tests/support/notes.ts";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: NoteView,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: { note: ILLNESS },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <NoteView {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof NoteView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows a note dated to one day. */
export const Day: Story = {};

/** Shows a note with a time range in home time. */
export const TimeRange: Story = {
  args: {
    note: {
      ...ILLNESS,
      firstNight: Temporal.PlainDate.from("2026-11-24"),
      startsAt: Temporal.Instant.from("2026-11-25T08:13:30Z"),
      endsAt: Temporal.Instant.from("2026-11-25T08:14:10Z"),
      body: "Mask leak while Robin turned over.",
    },
  },
};

/** Shows a note that Sam edited the next day. */
export const Edited: Story = {
  args: {
    note: {
      ...ILLNESS,
      updatedAt: Temporal.Instant.from("2026-11-13T15:00:00Z"),
      updatedByEmail: "sam@example.com",
      updatedByName: "Sam",
    },
  },
};

/** Shows a deleted note. */
export const Deleted: Story = {
  args: { note: { ...ILLNESS, deletedAt: Temporal.Instant.from("2026-11-20T15:00:00Z") } },
};
