import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor } from "storybook/test";
import { ClauseRow } from "../../src/explore/ClauseRow.tsx";
import { TextField } from "../../src/ui/aria/TextField.tsx";

const meta = {
  component: ClauseRow,
  args: {
    label: "Calculations",
    noun: { one: "calculation", many: "calculations" },
    chips: ["COUNT", "P95(duration) · s"],
    max: 10,
    renderEditor: () => <TextField label="Column" />,
  },
  // The story keeps the chips in React state, so a removed chip leaves the row.
  render: function Render(args) {
    const [chips, setChips] = useState(args.chips);

    return (
      <ClauseRow
        {...args}
        chips={chips}
        onRemove={(index) => {
          setChips(chips.filter((_, at) => at !== index));
        }}
      />
    );
  },
} satisfies Meta<typeof ClauseRow>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A row with two clauses. */
export const Chips: Story = {};

/** A row without clauses has only the add button. */
export const Empty: Story = { args: { chips: [] } };

/** A row at its limit, with the add button disabled and the count beside it. */
export const AtLimit: Story = {
  args: { max: 2 },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Add calculation" })).toBeDisabled();
    await expect(canvas.getByText("2 of 2 calculations")).toBeVisible();
  },
};

/** A chip's editor, open under the chip. */
export const EditorOpen: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("row", { name: /^P95/v }));
    const dialog = await screen.findByRole("dialog", { name: /^Edit P95/v });
    // The popover fades in, so the dialog becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(dialog).toBeVisible();
    });
  },
};

/** The row with content after the add button, as the Order row has its Limit field. */
export const TrailingContent: Story = {
  args: {
    label: "Order",
    noun: { one: "order", many: "orders" },
    chips: ["COUNT, descending"],
    children: <span>Limit 100</span>,
  },
};
