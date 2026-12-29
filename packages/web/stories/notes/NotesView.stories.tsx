import { NoteCategory } from "@airway/contract/notes/values";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { NotesView } from "../../src/notes/NotesView.tsx";
import { NoteView } from "../../src/notes/NoteView.tsx";
import { ILLNESS_NOTE, NOTES } from "../../tests/support/notes.ts";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: NotesView,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: { notes: NOTES, categories: [], onCategoriesChange: fn(), detail: null },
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
    await expect(canvas.getByPlaceholderText("All categories")).toBeVisible();
  },
};

/** Shows an open note beside the list. On a phone, only the note shows. */
export const OpenNote: Story = {
  args: {
    detail: (
      <NoteView
        actions={null}
        busy={false}
        note={ILLNESS_NOTE}
        onDelete={fn()}
        onOpenHistory={fn()}
        onRestore={fn()}
      >
        {null}
      </NoteView>
    ),
  },
};

/** Shows the empty state before anyone adds a note. */
export const Empty: Story = { args: { notes: [] } };

/** Shows the list filtered to equipment and illness notes. */
export const Filtered: Story = {
  args: {
    categories: [NoteCategory.Equipment, NoteCategory.Illness],
  },
};

/** Shows a filter that matches no notes. */
export const NoMatches: Story = {
  args: {
    notes: NOTES.filter((note) => note.category !== NoteCategory.Study),
    categories: [NoteCategory.Study],
  },
};
