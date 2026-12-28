import { expect, test } from "./fixtures.ts";
import { lastNight, syntheticOptions } from "./server.ts";

// The trends page's address for the 10 base synthetic nights.
const trends = `/trends/night/${String(syntheticOptions().start)}/${String(lastNight())}`;
// The chart draws the fifth night at this fraction of the chart's width from the left edge.
const BUCKET_X = 0.46;
const BUCKET_NIGHT = lastNight().subtract({ days: 5 });
const TIME = /\d+:\d\d:\d\d [AP]M C[DS]T$/v;

test("a person follows the links from the AHI tile to an event's waveform and saves a note, which the tile then counts", async ({
  page,
}) => {
  let documents = 0;
  page.on("request", (request) => {
    if (request.resourceType() === "document") {
      documents += 1;
    }
  });

  await test.step("the AHI tile opens its query in the explorer", async () => {
    await page.goto(trends);
    await page.getByRole("link", { name: /AHI by night/v }).click();

    await expect(page.getByRole("application", { name: /^AVG\(ahi\)/v })).toBeVisible();
  });

  await test.step("the person changes the query in the builder to a count of events by type", async () => {
    await page.getByRole("combobox", { name: "Dataset" }).click();
    await page.getByRole("option", { name: "events" }).click();
    await page.getByRole("button", { name: "Add breakdown" }).click();
    await page.getByRole("combobox", { name: "Column" }).click();
    await page.getByRole("option", { name: /^type/v }).click();
    await page.getByRole("button", { name: "Run" }).click();

    await expect(page.getByRole("rowheader", { name: "Obstructive apnea" })).toBeVisible();
  });

  const row = page.getByRole("table", { name: "Rows" }).getByRole("row").nth(1);

  await test.step("a click on the chart lists the rows of the bucket under the pointer", async () => {
    const chart = page.getByRole("application", { name: /^COUNT events per night/v });
    const box = await chart.boundingBox();

    // The nights on either side are about 40 px from the pointer, so the click selects the fifth
    // night's bucket.
    await chart.click({
      position: { x: (box?.width ?? 0) * BUCKET_X, y: (box?.height ?? 0) / 2 },
    });

    await expect(row).toBeVisible();
  });

  // The row's cell after the night is the event's time, which reads like "3:49:37 AM CST". The
  // line under the panel's heading starts with the event's type, such as "Hypopnea · 3 rows".
  const cell = await row.getByRole("cell").nth(0).innerText();
  const summary = await page
    .getByRole("region")
    .filter({ has: page.getByRole("table", { name: "Rows" }) })
    .getByText(/ · (?:first )?\d+ rows?$/v)
    .innerText();
  const [type = ""] = summary.split(" · ");
  expect(cell).toMatch(TIME);
  const [time = ""] = TIME.exec(cell) ?? [];

  const [night, from, to] =
    await test.step("the row opens the waveform viewer at a 5-minute stretch that contains the row's event", async () => {
      await row.click();

      await expect(
        page.getByRole("img", { name: /^Flow, pressure, leak, and flow limitation, /v }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("table", { name: "Events in view" })
          .getByRole("row")
          .filter({ hasText: time }),
      ).toContainText(type);
      // The row's link navigates inside the app, so the browser has loaded only the first page.
      expect(documents).toBe(1);

      const address = new URL(page.url()).pathname.split("/").slice(-3);
      const [bucket, from = "", to = ""] = address;

      expect(bucket).toBe(String(BUCKET_NIGHT));
      // The bucket's first event is more than 150 s from the start and the end of the night's
      // recordings, so the viewer opens the whole 5 minutes.
      expect(Temporal.Instant.from(from).until(Temporal.Instant.from(to)).total("seconds")).toBe(
        300,
      );

      return address;
    });

  await test.step("Add note opens the new note form with the night and the stretch filled in, and Save note saves the note", async () => {
    await page.getByRole("link", { name: "Add note" }).click();

    await expect(
      page.getByText("The waveform viewer filled in the night and the time range."),
    ).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ night, from, to });

    await page.getByRole("combobox", { name: "Category" }).click();
    await page.getByRole("option", { name: "other" }).click();
    await page.getByRole("textbox", { name: "Body" }).fill("Synthetic note from the drill-down.");
    await page.getByRole("button", { name: "Save note" }).click();

    await expect(page).toHaveURL(/\/notes\/\d+$/v);
  });

  await test.step("the AHI tile counts the note", async () => {
    await page.goto(trends);

    await expect(page.getByRole("link", { name: /AHI by night/v })).toHaveAccessibleName(
      /1 note[,.]/v,
    );
  });
});
