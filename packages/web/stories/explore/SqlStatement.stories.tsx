import type { Meta, StoryObj } from "@storybook/react-vite";
import { SqlStatement } from "../../src/explore/SqlStatement.tsx";

const meta = {
  component: SqlStatement,
  args: {
    text: "select night, count(*) as events\nfrom events\nwhere type = 'obstructive_apnea'\ngroup by night\norder by night",
  },
} satisfies Meta<typeof SqlStatement>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A short link's SQL statement, shown as text because the explorer can't run SQL yet. */
export const Statement: Story = {};
