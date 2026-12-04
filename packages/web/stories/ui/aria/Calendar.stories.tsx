import type { Meta, StoryObj } from "@storybook/react-vite";
import { toCalendarDate } from "../../../src/lib/dates.ts";
import { Calendar } from "../../../src/ui/aria/Calendar.tsx";

const meta = {
  component: Calendar,
  args: {
    "aria-label": "Night",
    defaultValue: toCalendarDate(Temporal.PlainDate.from("2026-11-24")),
  },
} satisfies Meta<typeof Calendar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithUnavailableNights: Story = {
  args: {
    // A page marks nights without data as unavailable.
    isDateUnavailable: (date) => date.day % 7 === 5,
  },
};
