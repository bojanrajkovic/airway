import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmptyState } from "../../src/components/EmptyState.tsx";

const meta = {
  component: EmptyState,
  args: {
    title: "No nights yet",
    children: "Trends appear after airway imports its first night.",
  },
} satisfies Meta<typeof EmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NoNights: Story = {};
