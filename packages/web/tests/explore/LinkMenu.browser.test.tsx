import { afterEach, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { LinkMenu } from "../../src/explore/LinkMenu.tsx";
import "../../src/styles/base.css";

const LINKS = {
  link: "https://airway.example/explore?q=%7B%22v%22%3A1%7D",
  shortLink: "https://airway.example/s/abcdefghjk",
};

afterEach(() => {
  vi.restoreAllMocks();
});

it("copies the full link and the short link", async () => {
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await render(<LinkMenu links={LINKS} />);

  await screen.getByRole("button", { name: "Link" }).click();
  await screen.getByRole("menuitem", { name: "Copy link" }).click();
  await expect.element(screen.getByText("Link copied")).toBeVisible();
  await screen.getByRole("button", { name: "Link" }).click();
  await screen.getByRole("menuitem", { name: "Copy short link" }).click();

  await expect.poll(() => write.mock.calls).toStrictEqual([[LINKS.link], [LINKS.shortLink]]);
});

it("offers only the short link for a query over the link limit", async () => {
  const screen = await render(<LinkMenu links={{ ...LINKS, link: null }} />);

  await screen.getByRole("button", { name: "Link" }).click();

  await expect.element(screen.getByRole("menuitem", { name: "Copy short link" })).toBeVisible();
  expect(screen.getByRole("menuitem").elements()).toHaveLength(1);
});

it("disables the menu button without links", async () => {
  const screen = await render(<LinkMenu links={null} />);

  await expect.element(screen.getByRole("button", { name: "Link" })).toBeDisabled();
});
