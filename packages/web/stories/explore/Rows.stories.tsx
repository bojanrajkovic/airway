import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Rows } from "../../src/explore/Rows.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { eventRows, eventsByType } from "../../tests/support/results.ts";
import { withRouterAt } from "../support/router.tsx";

const byType = eventsByType();
const [obstructive] = byType.result.groups;

if (obstructive === undefined) {
  throw new Error("the story's result has no groups");
}

const WEEK = Temporal.PlainDate.from("2026-11-23");

const meta = {
  component: Rows,
  decorators: [
    (Story) => (
      <HomeZoneProvider value="America/New_York">
        <Story />
      </HomeZoneProvider>
    ),
    withRouterAt("/explore"),
  ],
  args: {
    ...byType,
    selection: { group: obstructive, bucket: WEEK },
    rows: eventRows(WEEK, 34),
  },
} satisfies Meta<typeof Rows>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The obstructive apneas in the week of Nov 23: the first 20 of 34 rows and a "Show all" button. */
export const WeekBucket: Story = {
  play: async ({ canvas, userEvent }) => {
    // The header row and the first 20 rows.
    await expect(canvas.getAllByRole("row")).toHaveLength(21);
    await userEvent.click(canvas.getByRole("button", { name: "Show all 34 rows" }));
    await expect(canvas.getAllByRole("row")).toHaveLength(35);
  },
};

/** The obstructive apneas from every week, which the panel lists after a click on their table row. */
export const WholeGroup: Story = {
  args: {
    selection: { group: obstructive, bucket: null },
    rows: eventRows(Temporal.PlainDate.from("2026-09-04"), 100, true),
  },
};

/** A bucket whose rows the server can't find, such as one that a new import changed. */
export const NoRows: Story = { args: { rows: eventRows(WEEK, 0) } };
