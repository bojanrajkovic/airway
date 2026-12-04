import type { Meta, StoryObj } from "@storybook/react-vite";
import { toCalendarDate } from "../../../src/lib/dates.ts";
import { DateField } from "../../../src/ui/aria/DateField.tsx";

const meta = {
  component: DateField,
  args: { label: "Night", defaultValue: toCalendarDate(Temporal.PlainDate.from("2026-11-24")) },
} satisfies Meta<typeof DateField>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  args: { defaultValue: null, description: "The first night with the new mask." },
};

export const Invalid: Story = {
  args: { isInvalid: true, errorMessage: "Pick a night with data." },
};

export const Disabled: Story = { args: { isDisabled: true } };
