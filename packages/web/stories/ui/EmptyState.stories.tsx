import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmptyState } from "../../src/ui/EmptyState.tsx";

const meta = {
  component: EmptyState,
  args: {
    title: "No nights yet",
    children: "Nights appear here after the first import from the CPAP's SD card.",
  },
} satisfies Meta<typeof EmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NoNights: Story = {};
