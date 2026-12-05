import { expect, test } from "./fixtures.ts";
import { lastNight, syntheticOptions } from "./server.ts";

// The 10 base synthetic nights.
const NIGHTS = { from: String(syntheticOptions().start), to: String(lastNight()) };

const QUERY = {
  v: 1,
  dataset: "events",
  nights: NIGHTS,
  breakdowns: ["type"],
  granularity: "week",
};

test("a link to COUNT of events by type shows a chart and the results table", async ({ page }) => {
  await page.goto(`/explore?q=${encodeURIComponent(JSON.stringify(QUERY))}`);

  await expect(page.getByRole("img", { name: /^COUNT events per week/v })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
});
