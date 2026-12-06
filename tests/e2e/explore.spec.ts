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

  await expect(page.getByRole("application", { name: /^COUNT events per week/v })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "All groups" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
});

test("a click on a chart bucket lists its rows in the side panel", async ({ page }) => {
  // The query counts events per night over the base nights, so the bucket under the pointer has
  // events.
  const nightly = { v: 1, dataset: "events", nights: NIGHTS, granularity: "night" };
  await page.goto(`/explore?q=${encodeURIComponent(JSON.stringify(nightly))}`);
  const chart = page.getByRole("application", { name: /^COUNT events per night/v });
  await expect(chart).toBeVisible();

  await chart.click();

  const rows = page.getByRole("grid", { name: "Rows" });
  await expect(rows.getByRole("row").nth(1)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Rows" })).toHaveAttribute("aria-selected", "true");
});

test("Run on a new query runs it and shows a chart and the results table", async ({ page }) => {
  await page.goto("/explore");

  await page.getByRole("button", { name: "Run" }).click();

  await expect(page).toHaveURL(/\/explore\?q=/v);
  await expect(page.getByRole("application", { name: /^COUNT nights per night/v })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Results" }).getByRole("rowheader")).toBeVisible();
});

test("a breakdown by type added in the builder returns a row for each event type", async ({
  page,
}) => {
  await page.goto("/explore");

  await page.getByRole("button", { name: "nights Dataset" }).click();
  await page.getByRole("option", { name: "events" }).click();
  await page.getByRole("button", { name: "Add breakdown" }).click();
  await page.getByRole("combobox", { name: "Column" }).click();
  await page.getByRole("option", { name: /^type/v }).click();
  await page.getByRole("button", { name: "Run" }).click();

  await expect(page.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "All groups" })).toBeVisible();
});
