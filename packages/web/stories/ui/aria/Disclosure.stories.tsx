import type { Meta, StoryObj } from "@storybook/react-vite";
import { Disclosure, DisclosureHeader, DisclosurePanel } from "../../../src/ui/aria/Disclosure.tsx";

const meta = {
  component: Disclosure,
  render: (args) => (
    <Disclosure {...args}>
      <DisclosureHeader>Builder</DisclosureHeader>
      <DisclosurePanel>Pick a calculation and a column.</DisclosurePanel>
    </Disclosure>
  ),
} satisfies Meta<typeof Disclosure>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Collapsed: Story = {};

export const Expanded: Story = { args: { defaultExpanded: true } };
