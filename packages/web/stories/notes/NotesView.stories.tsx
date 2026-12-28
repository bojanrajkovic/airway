import { NoteCategory } from "@airway/contract/notes/values";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { NotesView } from "../../src/notes/NotesView.tsx";
import { NOTES } from "../../tests/support/notes.ts";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: NotesView,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: { notes: NOTES, category: undefined, onCategoryChange: fn(), detail: null },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <NotesView {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof NotesView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows seven notes, one in each category, with no filter. */
export const List: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "All", pressed: true })).toBeVisible();
  },
};

/** Shows the empty state before anyone adds a note. */
export const Empty: Story = { args: { notes: [] } };

/** Shows the list filtered to equipment notes. */
export const Filtered: Story = {
  args: {
    notes: NOTES.filter((note) => note.category === NoteCategory.Equipment),
    category: NoteCategory.Equipment,
  },
};

/** Shows a filter that matches no notes. */
export const NoMatches: Story = { args: { notes: [], category: NoteCategory.Study } };
