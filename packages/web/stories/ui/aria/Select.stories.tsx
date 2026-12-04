import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select, SelectItem } from "../../../src/ui/aria/Select.tsx";

const meta = {
  component: Select,
  args: { label: "Calculation", placeholder: "Pick one", children: null },
  render: (args) => (
    <Select {...args}>
      <SelectItem id="avg">Average</SelectItem>
      <SelectItem id="median">Median</SelectItem>
      <SelectItem id="p95">95th percentile</SelectItem>
    </Select>
  ),
} satisfies Meta<typeof Select>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Selected: Story = { args: { defaultValue: "median" } };

export const Open: Story = { args: { defaultOpen: true } };

export const Invalid: Story = {
  args: { isRequired: true, isInvalid: true, errorMessage: "Pick a calculation." },
};
