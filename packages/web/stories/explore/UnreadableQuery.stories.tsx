import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { UnreadableQuery } from "../../src/explore/UnreadableQuery.tsx";
import { withRouter } from "../support/router.tsx";

const meta = {
  component: UnreadableQuery,
  decorators: [withRouter],
} satisfies Meta<typeof UnreadableQuery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const UnknownVersion: Story = {
  args: {
    raw: '{"v":2,"dataset":"events","nights":{"last":90},"calculations":[{"op":"COUNT"},{"op":"P95","column":"duration"}],"filters":[{"column":"duration","op":">=","value":10}],"breakdowns":["type"],"granularity":"week"}',
    issues: [{ path: "v", message: "Invalid input: expected 1" }],
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("heading", { name: "Couldn’t read this link" }),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Copy query text" })).toBeVisible();
  },
};

export const NotJson: Story = {
  args: {
    raw: '{"v":1,"dataset":"events","nights":{"last":',
    issues: [{ path: "", message: "the query isn't JSON" }],
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("the query isn't JSON")).toBeVisible();
  },
};
