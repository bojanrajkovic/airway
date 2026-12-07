import type { Meta, StoryObj } from "@storybook/react-vite";
import { Switch } from "../../../src/ui/aria/Switch.tsx";

const meta = { component: Switch, args: { children: "Outside mask-on time" } } satisfies Meta<
  typeof Switch
>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Off: Story = {};

export const On: Story = { args: { defaultSelected: true } };

export const Disabled: Story = { args: { defaultSelected: true, isDisabled: true } };
