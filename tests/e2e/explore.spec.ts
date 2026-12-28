import { expect, pickDay, test } from "./fixtures.ts";
import { lastNight, syntheticOptions } from "./server.ts";

// The 10 base synthetic nights.
const NIGHTS = { from: String(syntheticOptions().start), to: String(lastNight()) };

const QUERY = {
  v: 2,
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
  const nightly = { v: 2, dataset: "events", nights: NIGHTS, granularity: "night" };
  await page.goto(`/explore?q=${encodeURIComponent(JSON.stringify(nightly))}`);
  const chart = page.getByRole("application", { name: /^COUNT events per night/v });
  await expect(chart).toBeVisible();

  await chart.click();

  const rows = page.getByRole("table", { name: "Rows" });
  await expect(rows.getByRole("row").nth(1)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Rows" })).toHaveAttribute("aria-selected", "true");
});

test("Run on a new query runs it and shows a chart and the results table", async ({ page }) => {
  await page.goto("/explore");

  await page.getByRole("button", { name: "Run" }).click();

  await expect(page).toHaveURL(/\/explore\?q=/v);
  await expect(page.getByRole("application", { name: /^COUNT nights per night/v })).toBeVisible();
  await expect(page.getByRole("table", { name: "Results" }).getByRole("rowheader")).toBeVisible();
});

test("two clicks on a day in the Nights calendar run the query over that one night", async ({
  page,
}) => {
  await page.goto("/explore");

  await page.getByRole("button", { name: /^Dates: /v }).click();
  await pickDay(page, lastNight());
  await pickDay(page, lastNight());
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Run" }).click();

  await expect(page.getByRole("table", { name: "Results" }).getByRole("rowheader")).toHaveCount(1);
});

test("a breakdown by type added in the builder returns a row for each event type", async ({
  page,
}) => {
  await page.goto("/explore");

  await page.getByRole("combobox", { name: "Dataset" }).click();
  await page.getByRole("option", { name: "events" }).click();
  await page.getByRole("button", { name: "Add breakdown" }).click();
  await page.getByRole("combobox", { name: "Column" }).click();
  await page.getByRole("option", { name: /^type/v }).click();
  await page.getByRole("button", { name: "Run" }).click();

  await expect(page.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "All groups" })).toBeVisible();
});

test("Run on /explore/sql runs the statement, opens its short link, and adds it to the history", async ({
  page,
}) => {
  const statement = "select night, count(*) as events from events group by night";
  await page.goto("/explore/sql");

  await page.getByRole("textbox", { name: "SQL statement" }).fill(statement);
  await page.getByRole("button", { name: "Run", exact: true }).click();

  await expect(page).toHaveURL(/\/s\/[0-9a-z]{10}$/v);
  await expect(page.getByRole("heading", { name: "events", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Results" }).getByRole("row").nth(1)).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Query history" })
      .getByRole("listitem")
      .filter({ hasText: statement }),
  ).toBeVisible();
});
