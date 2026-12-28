import { generateSyntheticNights } from "@airway/synthetic/model";
import { withClient } from "@airway/testing/database";
import { expect, test } from "./fixtures.ts";
import { DATABASE_URL_VARIABLE, lastNight, syntheticOptions } from "./server.ts";

const options = syntheticOptions();
const { nights } = generateSyntheticNights(options);

test("last night's cards show the figures of the night that arrived", async ({ page }) => {
  await page.goto("/");

  const cards = page.getByRole("region", { name: "Last night" });
  await expect(cards).toContainText(/AHI.*\d\.\d/v);
  // Last night is the last of the 10 base nights, so the nine nights before it have data.
  await expect(cards).toContainText("Compared with the 9 nights with data in the previous 30");
  await expect(cards).not.toContainText("arrive");
});

test("the AHI card lists an excluded event, and the event's time links to the waveform viewer", async ({
  page,
}) => {
  // The synthetic night with a disconnected hose is later than last night, so this test
  // marks one of last night's apneas as excluded.
  await withClient(process.env[DATABASE_URL_VARIABLE] ?? "", async (client) => {
    const night = String(lastNight());
    const { rowCount } = await client.query(
      `update derived.events set excluded_by = 'hose_disconnected'
       where (night, ts) = (
         select night, ts from derived.events
         where night = $1 and duration is not null order by ts limit 1
       )`,
      [night],
    );
    expect(rowCount).toBe(1);
    await client.query(
      `insert into derived.adjustments (night, adjustment, events, minutes)
       values ($1, 'hose_disconnected', 1, 1) on conflict do nothing`,
      [night],
    );
  });
  await page.goto("/");

  await page.getByRole("button", { name: "How the AHI was adjusted" }).click();
  await page.getByRole("button", { name: /Hose disconnected/v }).click();
  const event = page.getByRole("dialog").getByRole("listitem").getByRole("link");
  const time = (await event.textContent()) ?? "";
  await event.click();

  await expect(page).toHaveURL(new RegExp(`/waveform/${String(lastNight())}/`, "v"));
  await expect(
    page.getByRole("region", { name: "Events in view" }).getByRole("rowheader", { name: time }),
  ).toBeVisible();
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

  await page.getByRole("combobox", { name: "Event type" }).click();
  await page.getByRole("option", { name: "Hypopnea" }).click();

  await expect(page).toHaveURL(/\?events=hypopnea$/v);
  await expect(page.getByRole("link", { name: /^Hypopnea per hour of night/v })).toBeVisible();
});
