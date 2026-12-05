import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, waitFor } from "storybook/test";
import { LinkMenu } from "../../src/explore/LinkMenu.tsx";

const LINKS = {
  link: "https://airway.example/explore?q=%7B%22v%22%3A1%7D",
  shortLink: "https://airway.example/s/abcdefghjk",
};

const meta = {
  component: LinkMenu,
  args: { links: LINKS },
} satisfies Meta<typeof LinkMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The menu open with both links. */
export const Open: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Link" }));
    const menu = await screen.findByRole("menu");
    // The popover fades in, so the menu becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(menu).toBeVisible();
    });
    await expect(screen.getAllByRole("menuitem")).toHaveLength(2);
  },
};

/** The menu open with only the short link, for a query over the link limit. */
export const ShortLinkOnly: Story = {
  args: { links: { ...LINKS, link: null } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Link" }));
    const item = await screen.findByRole("menuitem", { name: "Copy short link" });
    // The popover fades in, so the item becomes visible a moment after the popover opens.
    await waitFor(async () => {
      await expect(item).toBeVisible();
    });
    await expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  },
};

/** The menu button while the draft has edits that haven't run, or before a query has run. */
export const Disabled: Story = {
  args: { links: null },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("button", { name: "Link" })).toBeDisabled();
  },
};
