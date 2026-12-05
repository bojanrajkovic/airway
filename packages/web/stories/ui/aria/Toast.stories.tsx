import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { AppToastRegion, toastQueue } from "../../../src/ui/aria/Toast.tsx";

const meta = { component: AppToastRegion } satisfies Meta<typeof AppToastRegion>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows the toast after a delete, with its Undo button. */
export const NoteDeleted: Story = {
  play: async ({ canvasElement }) => {
    // The region renders into the document body, outside the story's canvas.
    const page = within(canvasElement.ownerDocument.body);
    toastQueue.add({ title: "Note deleted", action: { label: "Undo", onAction: fn() } });
    await expect(await page.findByRole("button", { name: "Undo" })).toBeVisible();
  },
};

/** Shows an error toast, which has no action. */
export const Failure: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    toastQueue.add({
      title: "Couldn't restore the note. The note doesn't exist.",
      action: null,
    });
    await expect(
      await page.findByText("Couldn't restore the note.", { exact: false }),
    ).toBeVisible();
  },
};
