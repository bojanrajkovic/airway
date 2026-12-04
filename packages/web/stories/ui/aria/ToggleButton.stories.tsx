import type { Meta, StoryObj } from "@storybook/react-vite";
import { ToggleButton } from "../../../src/ui/aria/ToggleButton.tsx";
import { ToggleButtonGroup } from "../../../src/ui/aria/ToggleButtonGroup.tsx";

const meta = { component: ToggleButton, args: { children: "Show leak" } } satisfies Meta<
  typeof ToggleButton
>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Off: Story = {};

export const On: Story = { args: { defaultSelected: true } };

export const Group: Story = {
  render: () => (
    <ToggleButtonGroup aria-label="Range" defaultSelectedKeys={["week"]} disallowEmptySelection>
      <ToggleButton id="day">Day</ToggleButton>
      <ToggleButton id="week">Week</ToggleButton>
      <ToggleButton id="month">Month</ToggleButton>
    </ToggleButtonGroup>
  ),
};
