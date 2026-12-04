import type { Meta, StoryObj } from "@storybook/react-vite";
import { toTime } from "../../../src/lib/dates.ts";
import { TimeField } from "../../../src/ui/aria/TimeField.tsx";

const meta = {
  component: TimeField,
  args: {
    label: "Bedtime",
    hourCycle: 24,
    defaultValue: toTime(Temporal.PlainTime.from("22:30")),
  },
} satisfies Meta<typeof TimeField>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = { args: { defaultValue: null } };

export const Invalid: Story = {
  args: { isInvalid: true, errorMessage: "Enter a bedtime before the wake time." },
};

export const Disabled: Story = { args: { isDisabled: true } };
