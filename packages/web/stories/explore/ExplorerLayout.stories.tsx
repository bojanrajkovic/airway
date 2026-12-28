import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import { ExplorerLayout } from "../../src/explore/ExplorerLayout.tsx";
import { History as HistoryList } from "../../src/explore/History.tsx";
import { SidePanel, type PanelTab } from "../../src/explore/SidePanel.tsx";
import { AppShell } from "../../src/layout/AppShell.tsx";
import { EmptyState } from "../../src/components/EmptyState.tsx";
import { historyEntries } from "../../tests/support/history.ts";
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
    // The render function passes a SidePanel with its tab in state.
    current: "builder",
    panel: null,
    panelLabel: "Rows and history",
    panelOpen: false,
    onPanelOpenChange: fn(),
  },
  // `panelOpen` sets whether the panel starts open. After that, the story keeps the open state and
  // the panel's tab in React state.
  render: function Render(args) {
    const [open, setOpen] = useState(args.panelOpen);
    const [tab, setTab] = useState<PanelTab>("rows");

    return (
      <AppShell
        status={{ deviceModel: "AirSense 10", displayName: "Robin", timeZone: "America/New_York" }}
      >
        <ExplorerLayout
          {...args}
          onPanelOpenChange={setOpen}
          panel={
            <SidePanel
              history={
                <HistoryList
                  entries={historyEntries()}
                  loadingOlder={false}
                  onOlder={null}
                  onOpen={() => undefined}
                />
              }
              onTabChange={setTab}
              rows={null}
              tab={tab}
            />
          }
          panelOpen={open}
        />
      </AppShell>
    );
  },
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
  args: { current: "sql" },
  decorators: [withRouterAt("/explore/sql")],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "SQL" })).toHaveAttribute("aria-current", "page");
  },
};

/** Shows a builder query opened from a short link, whose URL contains neither editor's path. */
export const ShortLink: Story = {
  decorators: [withRouterAt("/s/abcdefghjk")],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: "Builder" })).toHaveAttribute(
      "aria-current",
      "page",
    );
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

/**
 * Shows the panel open as a drawer on the right, at a tablet's width. The screenshots show the
 * docked panel at desktop width and the sheet at phone width.
 */
export const Drawer: Story = {
  decorators: [withRouterAt("/explore")],
  globals: { viewport: { value: "tablet" } },
  args: { panelOpen: true },
  play: async () => {
    const dialog = await screen.findByRole("dialog", { name: "Rows and history" });
    // The overlay fades in, so the dialog becomes visible a moment after it opens.
    await waitFor(async () => {
      await expect(dialog).toBeVisible();
    });
  },
};

/** Shows the panel open as a sheet at the bottom, at a phone's width. */
export const Sheet: Story = {
  decorators: [withRouterAt("/explore")],
  globals: { viewport: { value: "mobile2" } },
  args: { panelOpen: true },
  play: async () => {
    const dialog = await screen.findByRole("dialog", { name: "Rows and history" });
    // The overlay fades in, so the dialog becomes visible a moment after it opens.
    await waitFor(async () => {
      await expect(dialog).toBeVisible();
    });
  },
};
