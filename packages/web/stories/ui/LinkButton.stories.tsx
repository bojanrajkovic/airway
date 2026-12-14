import type { Meta, StoryObj } from "@storybook/react-vite";
import { LinkButton } from "../../src/ui/LinkButton.tsx";

const meta = {
  component: LinkButton,
  args: { children: "Add note", href: "/notes/new", variant: "primary" },
} satisfies Meta<typeof LinkButton>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Primary: Story = {};

export const Secondary: Story = { args: { variant: "secondary" } };
