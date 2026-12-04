import type { Meta, StoryObj } from "@storybook/react-vite";
import { toCalendarDate } from "../../../src/lib/dates.ts";
import { DateRangePicker } from "../../../src/ui/aria/DateRangePicker.tsx";

const meta = {
  component: DateRangePicker,
  args: {
    label: "Nights",
    defaultValue: {
      start: toCalendarDate(Temporal.PlainDate.from("2026-11-16")),
      end: toCalendarDate(Temporal.PlainDate.from("2026-11-24")),
    },
  },
} satisfies Meta<typeof DateRangePicker>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = { args: { defaultOpen: true } };

export const Invalid: Story = {
  args: { isInvalid: true, errorMessage: "Pick at most 90 nights." },
};
