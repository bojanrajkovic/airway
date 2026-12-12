import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { NoteForm } from "../../src/notes/NoteForm.tsx";
import type { NoteFormValues } from "../../src/notes/noteInput.ts";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: NoteForm,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: {
    title: "Add note",
    fields: "all",
    initial: {
      firstNight: null,
      lastNight: null,
      datePrecision: DatePrecision.Day,
      category: null,
      from: null,
      to: null,
      body: "",
    },
    notice: null,
    pending: false,
    serverMessage: null,
    storedRange: null,
    onSubmitStart: fn(),
    onSubmit: fn(),
    onCancel: fn(),
  },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <NoteForm {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof NoteForm>;

export default meta;

type Story = StoryObj<typeof meta>;

const FILLED: NoteFormValues = {
  firstNight: Temporal.PlainDate.from("2026-11-24"),
  lastNight: null,
  datePrecision: DatePrecision.Day,
  category: NoteCategory.Equipment,
  from: Temporal.PlainTime.from("03:13:30"),
  to: Temporal.PlainTime.from("03:14:10"),
  body: "Mask leak while Robin turned over.",
};

/** Shows the empty form. */
export const Empty: Story = {};

/** Shows a night with a time range, and the line that says which day each time falls on. */
export const TimeRange: Story = { args: { initial: FILLED } };

/** Shows the line under the title for a form that a link from the waveform viewer filled in. */
export const Prefilled: Story = {
  args: {
    initial: { ...FILLED, category: null, body: "" },
    notice: "The waveform viewer filled in the night and the time range.",
  },
};

/** Shows a summer night, which opens at 13:00 home time. */
export const SummerNight: Story = {
  args: { initial: { ...FILLED, firstNight: Temporal.PlainDate.from("2026-07-14") } },
};

/** Shows a note dated to the month, which has no time range. */
export const Month: Story = {
  args: { initial: { ...FILLED, datePrecision: DatePrecision.Month, from: null, to: null } },
};

/** Shows each field's error after an invalid submit. */
export const Invalid: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save note" }));
    await expect(await canvas.findByText("Choose the first night.")).toBeVisible();
  },
};

/** Shows the server's reason for rejecting a save. */
export const ServerMessage: Story = {
  args: {
    initial: FILLED,
    serverMessage: "The time range must fall inside the note's nights.",
  },
};

/** Shows the form while the save runs. */
export const Saving: Story = { args: { initial: FILLED, pending: true } };

/** Shows a finding note's edit form, where only the body can change. */
export const FindingEdit: Story = {
  args: {
    title: "Edit note",
    fields: "body",
    initial: {
      ...FILLED,
      firstNight: Temporal.PlainDate.from("2026-11-01"),
      lastNight: Temporal.PlainDate.from("2026-11-30"),
      category: NoteCategory.Finding,
      from: null,
      to: null,
      body: "Hypopneas cluster between 03:00 and 05:00.",
    },
  },
};
