import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { ExplorerLayout } from "../../src/explore/ExplorerLayout.tsx";
import { RunActions } from "../../src/explore/RunActions.tsx";
import { withRouterAt } from "../support/router.tsx";

const meta = {
  component: RunActions,
  args: { canRun: true, edited: false, status: { kind: "idle" }, onRun: fn() },
  decorators: [
    // Below 640 px, the explorer's action row lays out the text in RunActions, so the story renders RunActions inside ExplorerLayout.
    (Story) => (
      <ExplorerLayout
        current="builder"
        actions={<Story />}
        editor={null}
        onPanelOpenChange={() => undefined}
        panel={null}
        panelLabel="Rows and history"
        panelOpen={false}
        results={null}
      />
    ),
    withRouterAt("/explore"),
  ],
} satisfies Meta<typeof RunActions>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The draft matches the query that ran. */
export const Idle: Story = {};

/** The draft differs from the query that ran. */
export const Edited: Story = { args: { edited: true } };

/** A draft over the link limit runs before the page opens its short link. */
export const Running: Story = {
  args: { edited: true, status: { kind: "running" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Running…" })).toBeDisabled();
  },
};

/** `query.run` failed for a draft over the link limit. */
export const Failed: Story = {
  args: {
    edited: true,
    status: { kind: "failed", message: "The database is down." },
  },
};
