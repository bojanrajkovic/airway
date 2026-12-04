import type { Meta, StoryObj } from "@storybook/react-vite";
import { Link } from "../../../src/ui/aria/Link.tsx";

const meta = {
  component: Link,
  args: { href: "#night", children: "Open the night of Robin's AirSense 10" },
} satisfies Meta<typeof Link>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Disabled: Story = { args: { isDisabled: true } };
