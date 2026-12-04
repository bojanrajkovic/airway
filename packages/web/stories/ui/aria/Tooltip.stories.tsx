import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../../src/ui/aria/Button.tsx";
import { Tooltip, TooltipTrigger } from "../../../src/ui/aria/Tooltip.tsx";

const meta = { component: Tooltip } satisfies Meta<typeof Tooltip>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Open: Story = {
  args: { children: null },
  render: () => (
    <TooltipTrigger defaultOpen>
      <Button variant="secondary">AHI</Button>
      <Tooltip>Apnea-hypopnea index: events per hour of use</Tooltip>
    </TooltipTrigger>
  ),
};
