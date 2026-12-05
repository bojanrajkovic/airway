import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, waitFor } from "storybook/test";
import { ExplorerLayout } from "../../src/explore/ExplorerLayout.tsx";
import { SidePanel } from "../../src/explore/SidePanel.tsx";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { EmptyState } from "../../src/ui/EmptyState.tsx";
import { withRouterAt } from "../support/router.tsx";

const meta = {
  component: ExplorerLayout,
  parameters: { gutter: false },
  args: {
    editor: null,
    actions: null,
    results: (
      <EmptyState title="No results yet">
        Choose a dataset, what to calculate, and which nights, then press Run. A chart for each
        calculation and the results table appear here.
      </EmptyState>
    ),
    panel: <SidePanel />,
  },
  render: (args) => (
    <AppShell
      status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
    >
      <ExplorerLayout {...args} />
    </AppShell>
  ),
} satisfies Meta<typeof ExplorerLayout>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Shows the builder before the first run. */
export const Builder: Story = {
  decorators: [withRouterAt("/explore")],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Builder" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(canvas.getByRole("link", { name: "SQL" })).not.toHaveAttribute("aria-current");
  },
};

/** Shows the SQL view with an empty editor area. */
export const Sql: Story = {
  decorators: [withRouterAt("/explore/sql")],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "SQL" })).toHaveAttribute("aria-current", "page");
  },
};

/** Shows the History tab in the side panel. */
export const History: Story = {
  decorators: [withRouterAt("/explore")],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("tab", { name: "History" }));
    await expect(canvas.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  },
};

/** Opens the panel as a drawer on the right, at a tablet's width. */
export const Drawer: Story = {
  decorators: [withRouterAt("/explore")],
  globals: { viewport: { value: "tablet" } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Rows and history" }));
    const dialog = await screen.findByRole("dialog", { name: "Rows and history" });
    // The overlay fades in, so the dialog becomes visible a moment after it opens.
    await waitFor(async () => {
      await expect(dialog).toBeVisible();
    });
  },
};

/** Opens the panel as a sheet at the bottom, at a phone's width. */
export const Sheet: Story = {
  decorators: [withRouterAt("/explore")],
  globals: { viewport: { value: "mobile2" } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Rows and history" }));
    const dialog = await screen.findByRole("dialog", { name: "Rows and history" });
    // The overlay fades in, so the dialog becomes visible a moment after it opens.
    await waitFor(async () => {
      await expect(dialog).toBeVisible();
    });
  },
};
