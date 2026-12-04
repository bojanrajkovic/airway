import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../../src/ui/aria/Button.tsx";
import { Dialog, DialogTrigger } from "../../../src/ui/aria/Dialog.tsx";
import { Popover } from "../../../src/ui/aria/Popover.tsx";

const meta = { component: Popover } satisfies Meta<typeof Popover>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Open: Story = {
  args: { children: null },
  render: () => (
    <DialogTrigger defaultOpen>
      <Button variant="secondary">Event details</Button>
      <Popover>
        <Dialog aria-label="Event details">Central apnea at 03:12, 14 seconds.</Dialog>
      </Popover>
    </DialogTrigger>
  ),
};
