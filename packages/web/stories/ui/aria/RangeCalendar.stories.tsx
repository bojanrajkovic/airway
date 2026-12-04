import type { Meta, StoryObj } from "@storybook/react-vite";
import { toCalendarDate } from "../../../src/lib/dates.ts";
import { RangeCalendar } from "../../../src/ui/aria/RangeCalendar.tsx";

const meta = {
  component: RangeCalendar,
  args: {
    "aria-label": "Nights",
    defaultValue: {
      start: toCalendarDate(Temporal.PlainDate.from("2026-11-16")),
      end: toCalendarDate(Temporal.PlainDate.from("2026-11-24")),
    },
  },
} satisfies Meta<typeof RangeCalendar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
