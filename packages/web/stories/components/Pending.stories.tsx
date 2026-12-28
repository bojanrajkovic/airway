import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Pending } from "../../src/components/Pending.tsx";

const meta = { component: Pending } satisfies Meta<typeof Pending>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Waits for "Loading…", which `Pending` shows after half a second. */
export const Loading: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Loading…")).toBeVisible();
  },
};
