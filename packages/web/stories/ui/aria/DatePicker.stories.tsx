import type { Meta, StoryObj } from "@storybook/react-vite";
import { toCalendarDate } from "../../../src/lib/dates.ts";
import { DatePicker } from "../../../src/ui/aria/DatePicker.tsx";

const meta = {
  component: DatePicker,
  args: { label: "Night", defaultValue: toCalendarDate(Temporal.PlainDate.from("2026-11-24")) },
} satisfies Meta<typeof DatePicker>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = { args: { defaultOpen: true } };

export const Invalid: Story = {
  args: { isInvalid: true, errorMessage: "Pick a night with data." },
};
