import { expect, test } from "./fixtures.ts";

const PATHS = [
  "/",
  "/trends",
  "/night/2030-01-12",
  "/explore",
  "/explore/sql",
  "/s/abc123",
  "/notes",
  "/notes/new",
  "/notes/1",
];

for (const path of PATHS) {
  test(`${path} renders the header and a heading from the built server`, async ({ page }) => {
    await page.goto(path);

    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
  });
}
