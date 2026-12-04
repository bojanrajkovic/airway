import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, waitFor } from "storybook/test";
import { ComboBox, ComboBoxItem } from "../../../src/ui/aria/ComboBox.tsx";

const meta = {
  component: ComboBox,
  args: { label: "Column", placeholder: "Search columns", children: null },
  render: (args) => (
    <ComboBox {...args}>
      <ComboBoxItem id="ahi">ahi</ComboBoxItem>
      <ComboBoxItem id="usage">usage_minutes</ComboBoxItem>
      <ComboBoxItem id="leak">leak_p95</ComboBoxItem>
    </ComboBox>
  ),
} satisfies Meta<typeof ComboBox>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button"));
    const option = await screen.findByRole("option", { name: "ahi" });

    // The list box opens in a popover outside the story's root, and fades in.
    await waitFor(async () => {
      await expect(option).toBeVisible();
    });
  },
};
