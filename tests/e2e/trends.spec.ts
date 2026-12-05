import { syntheticNights } from "@airway/synthetic/model";
import { expect, test } from "./fixtures.ts";
import { lastNight, syntheticOptions } from "./server.ts";

const options = syntheticOptions();
const { nights } = syntheticNights(options)._unsafeUnwrap();

test("the Last night card shows the figures of the night that arrived", async ({ page }) => {
  await page.goto("/");

  const card = page.getByRole("region", { name: "Last night" });
  await expect(card).toContainText(/\d\.\dAHI/v);
  await expect(card).not.toContainText("arrive");
});

test("a night-step range shows six tiles, and the AHI tile says the latest night has no data", async ({
  page,
}) => {
  // The folderless-day case has no segments, so the folder has no files for its night.
  const folderless = nights.find((night) => night.segments.length === 0)?.night;
  expect(folderless).toBeDefined();
  await page.goto(`/trends/night/${String(options.start)}/${String(folderless)}`);

  const tiles = page.getByRole("link", { name: /by night/v });
  await expect(tiles).toHaveCount(6);
  await expect(page.getByRole("link", { name: /AHI by night/v })).toHaveAccessibleName(
    /The latest night has no data\./v,
  );
});

test("picking an event type sets ?events= and labels the heatmap with that type", async ({
  page,
}) => {
  await page.goto(`/trends/night/${String(options.start)}/${String(lastNight())}`);

  await page.getByRole("button", { name: /Event type/v }).click();
  await page.getByRole("option", { name: "Hypopnea" }).click();

  await expect(page).toHaveURL(/\?events=hypopnea$/v);
  await expect(page.getByRole("link", { name: /^Hypopnea per hour of night/v })).toBeVisible();
});
