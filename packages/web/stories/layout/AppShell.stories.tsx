import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: AppShell,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: {
    displayName: "Robin",
    deviceModel: "AirSense 10",
    timeZone: "America/New_York",
    children: <h1>Trends</h1>,
  },
} satisfies Meta<typeof AppShell>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WithDeviceModel: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Robin · AirSense 10")).toBeVisible();
  },
};

export const WithoutDeviceModel: Story = {
  args: { deviceModel: null },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Robin", { exact: true })).toBeVisible();
  },
};
