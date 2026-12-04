import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../../src/ui/aria/Button.tsx";
import { Menu, MenuItem, MenuTrigger } from "../../../src/ui/aria/Menu.tsx";

const meta = { component: Menu } satisfies Meta<typeof Menu>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Open: Story = {
  render: () => (
    <MenuTrigger defaultOpen>
      <Button variant="secondary">Note actions</Button>
      <Menu>
        <MenuItem>Edit</MenuItem>
        <MenuItem>Copy link</MenuItem>
        <MenuItem isDisabled>Move</MenuItem>
        <MenuItem>Delete</MenuItem>
      </Menu>
    </MenuTrigger>
  ),
};
