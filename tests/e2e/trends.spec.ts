import { generateSyntheticNights } from "@airway/synthetic/model";
import { expect, test } from "./fixtures.ts";
import { lastNight, syntheticOptions } from "./server.ts";

const options = syntheticOptions();
const { nights } = generateSyntheticNights(options);

test("the Last night card shows the figures of the night that arrived", async ({ page }) => {
  await page.goto("/");

  const card = page.getByRole("region", { name: "Last night" });
  await expect(card).toContainText(/\d\.\dAHI/v);
  await expect(card).not.toContainText("arrive");
});

test("a night-step range shows six tiles, and the AHI tile says the latest night has no data", async ({
  page,
}) => {
  // The unused-days case skips some days, and STR.edf records those days as unused.
  const used = new Set(nights.map(({ night }) => night.toString()));
  const unused = nights
    .map(({ night }) => night.add({ days: 1 }))
    .find((day) => !used.has(day.toString()));
  expect(unused).toBeDefined();
  await page.goto(`/trends/night/${String(options.start)}/${String(unused)}`);

  const tiles = page.getByRole("link", { name: /by night/v });
  await expect(tiles).toHaveCount(6);
  await expect(page.getByRole("link", { name: /AHI by night/v })).toHaveAccessibleName(
    /The latest night has no data\./v,
  );
});

test("the AHI tile opens its query in the explorer, and the browser loads the app once", async ({
  page,
}) => {
  let documents = 0;
  page.on("request", (request) => {
    if (request.resourceType() === "document") {
      documents += 1;
    }
  });
  await page.goto(`/trends/night/${String(options.start)}/${String(lastNight())}`);

  await page.getByRole("link", { name: /AHI by night/v }).click();

  await expect(page.getByRole("application", { name: /^AVG\(ahi\)/v })).toBeVisible();
  expect(documents).toBe(1);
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
