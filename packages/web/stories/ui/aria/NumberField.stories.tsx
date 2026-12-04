import type { Meta, StoryObj } from "@storybook/react-vite";
import { NumberField } from "../../../src/ui/aria/NumberField.tsx";

const meta = {
  component: NumberField,
  args: { label: "Limit", defaultValue: 100, minValue: 1 },
} satisfies Meta<typeof NumberField>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = { args: { isInvalid: true, errorMessage: "Pick at least 1." } };

export const Disabled: Story = { args: { isDisabled: true } };
