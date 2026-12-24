import { Channel } from "@airway/contract/author";
import { NoteCategory } from "@airway/contract/notes/values";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { NoteConflict } from "../../src/notes/NoteConflict.tsx";
import { NoteForm } from "../../src/notes/NoteForm.tsx";
import { toFormValues } from "../../src/notes/noteInput.ts";
import { ILLNESS_NOTE as ILLNESS } from "../../tests/support/notes.ts";
import { withRouter } from "../support/router.tsx";

const EDIT = {
  updatedAt: Temporal.Instant.from("2026-11-13T15:00:00Z"),
  updatedByEmail: "sam@example.com",
  updatedByName: "Sam",
  updatedByChannel: Channel.Web,
};

const meta = {
  component: NoteConflict,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: {
    loaded: ILLNESS,
    stored: { ...ILLNESS, ...EDIT, body: "Congested, humidifier up two steps." },
  },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <NoteForm
        title="Edit note"
        fields="all"
        initial={{ ...toFormValues(ILLNESS, "America/New_York"), body: "Congested all week." }}
        notice={null}
        pending={false}
        serverMessage={<NoteConflict {...args} />}
        storedRange={null}
        onSubmitStart={() => undefined}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />
    </AppShell>
  ),
} satisfies Meta<typeof NoteConflict>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows the edit form after Sam saved a different body first. */
export const Body: Story = {};

/** Shows the edit form after Sam changed every field. */
export const EveryField: Story = {
  args: {
    stored: {
      ...ILLNESS,
      ...EDIT,
      lastNight: Temporal.PlainDate.from("2026-11-14"),
      startsAt: Temporal.Instant.from("2026-11-13T08:13:30Z"),
      endsAt: Temporal.Instant.from("2026-11-13T08:14:10Z"),
      category: NoteCategory.Other,
      body: "Congested, humidifier up two steps.\n\nBack to normal by the weekend.",
    },
  },
};
