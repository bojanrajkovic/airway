import type { Meta, StoryObj } from "@storybook/react-vite";
import { ListBox, ListBoxItem } from "../../../src/ui/aria/ListBox.tsx";

const meta = { component: ListBox } satisfies Meta<typeof ListBox>;

export default meta;

type Story = StoryObj<typeof meta>;

export const SingleSelection: Story = {
  render: () => (
    <ListBox aria-label="Event type" selectionMode="single" defaultSelectedKeys={["obstructive"]}>
      <ListBoxItem id="obstructive">Obstructive apnea</ListBoxItem>
      <ListBoxItem id="central">Central apnea</ListBoxItem>
      <ListBoxItem id="hypopnea">Hypopnea</ListBoxItem>
      <ListBoxItem id="unclassified" isDisabled>
        Unclassified
      </ListBoxItem>
    </ListBox>
  ),
};
