import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { ErrorPanel } from "../../src/components/ErrorPanel.tsx";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: ErrorPanel,
  decorators: [withRouter],
} satisfies Meta<typeof ErrorPanel>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NoAccess: Story = {
  args: { error: { kind: "no-access" } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("heading", { name: "No access" })).toBeVisible();
  },
};

export const NotFound: Story = {
  args: { error: { kind: "not-found", path: "/trend" } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("link", { name: "Go to Trends" })).toBeVisible();
  },
};

export const Failure: Story = {
  args: {
    error: {
      kind: "failure",
      detail: "Error: summary.range failed\ncause: Error: connection refused",
    },
    onRetry: () => undefined,
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("button", { name: "Retry" })).toBeVisible();
  },
};
