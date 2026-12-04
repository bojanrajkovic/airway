import type { Meta, StoryObj } from "@storybook/react-vite";
import { GridList, GridListItem } from "../../../src/ui/aria/GridList.tsx";

const meta = {
  component: GridList,
  render: (args) => (
    <GridList aria-label="Notes" {...args}>
      <GridListItem id="leak">Mask leak after midnight</GridListItem>
      <GridListItem id="cushion">New cushion</GridListItem>
      <GridListItem id="humidity">Humidity up one step</GridListItem>
    </GridList>
  ),
} satisfies Meta<typeof GridList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Selectable: Story = {
  args: { selectionMode: "multiple", defaultSelectedKeys: ["cushion"] },
};
