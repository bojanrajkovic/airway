import type { Meta, StoryObj } from "@storybook/react-vite";
import { Radio, RadioGroup } from "../../../src/ui/aria/RadioGroup.tsx";

const meta = {
  component: RadioGroup,
  args: { label: "Range", defaultValue: "week" },
  render: (args) => (
    <RadioGroup {...args}>
      <Radio value="week">Week</Radio>
      <Radio value="month">Month</Radio>
      <Radio value="year" isDisabled>
        Year
      </Radio>
    </RadioGroup>
  ),
} satisfies Meta<typeof RadioGroup>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = {
  args: { defaultValue: null, isInvalid: true, errorMessage: "Pick a range." },
};
