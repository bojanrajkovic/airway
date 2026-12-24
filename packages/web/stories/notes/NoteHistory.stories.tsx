import type { NoteVersions } from "@airway/contract/api/procedures";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { NoteHistory } from "../../src/notes/NoteHistory.tsx";
import { ILLNESS_VERSIONS } from "../../tests/support/notes.ts";
import { withRouter } from "../support/router.tsx";

const [latest, ...earlier] = ILLNESS_VERSIONS;
// Repeats the earlier versions with new IDs, for a note with 13 versions.
const MANY: NoteVersions = [
  latest,
  ...[0, 1, 2, 3].flatMap((round) =>
    earlier.map((version) => ({ ...version, versionId: (version.versionId ?? 0) - round * 3 })),
  ),
];

const meta = {
  component: NoteHistory,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: { versions: ILLNESS_VERSIONS, onClose: fn() },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <NoteHistory {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof NoteHistory>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows the latest version, whose edit changed some words and added a list item. */
export const Latest: Story = {};

/** Shows an earlier version that also changed the note's nights. */
export const Earlier: Story = {
  play: async ({ canvas }) => {
    canvas.getByRole("slider", { name: "Version" }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(canvas.getByRole("link", { name: "Edit from this version" })).toBeVisible();
  },
};

/** Shows a note with more versions than the slider has room to label. */
export const Many: Story = { args: { versions: MANY } };

/** Shows the phone layout after one press of Older. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile2" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("4 of 4")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Older" }));
    await expect(await canvas.findByText("3 of 4")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Edit from this version" })).toBeVisible();
  },
};
