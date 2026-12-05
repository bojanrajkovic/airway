import { expect, test } from "./fixtures.ts";

test("the header shows the display name that app.status returns", async ({ page }) => {
  await page.goto("/explore");

  await expect(page.getByRole("banner")).toContainText("Sample Patient");
});

test("/ opens a trends range that ends on the last imported night", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/trends\/week\/\d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d/v);
  await expect(page.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
});

test("a 403 from the API shows the no-access panel under the header", async ({ page }) => {
  await page.route("**/trpc/**", async (route) => {
    await route.fulfill({ status: 403, json: { error: "not_allowed" } });
  });
  await page.goto("/explore");

  await expect(page.getByRole("heading", { level: 1, name: "No access" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
