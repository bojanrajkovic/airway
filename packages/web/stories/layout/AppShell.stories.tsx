import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { Pending } from "../../src/components/Pending.tsx";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: AppShell,
  decorators: [withRouter],
  parameters: { gutter: false },
  args: {
    status: { displayName: "Robin", deviceModel: "AirSense 10", timeZone: "America/New_York" },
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
  args: { status: { displayName: "Robin", deviceModel: null, timeZone: "America/New_York" } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("Robin", { exact: true })).toBeVisible();
  },
};

export const WithoutStatus: Story = {
  args: { status: null, children: <Pending /> },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("link", { name: "Trends" })).toBeVisible();
    await expect(canvas.queryByText("Robin", { exact: false })).toBeNull();
  },
};
