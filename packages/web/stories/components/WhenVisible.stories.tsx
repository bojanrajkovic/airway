import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { WhenVisible } from "../../src/components/WhenVisible.tsx";

const meta = {
  component: WhenVisible,
  args: { height: 120, children: <p>Usage by week, Sep 7 to Dec 2. Synthetic data.</p> },
} satisfies Meta<typeof WhenVisible>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The child is in view, so it renders. */
export const InView: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText("Usage by week, Sep 7 to Dec 2. Synthetic data."),
    ).toBeVisible();
  },
};
