import { syntheticOptions, lastNight } from "./server.ts";
import { expect, pickDay, test } from "./fixtures.ts";

const night = lastNight();
const options = syntheticOptions();

test("adds a note, finds its trends marker, deletes it, and restores it with Undo", async ({
  page,
}) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "No notes yet" })).toBeVisible();
  await page.getByRole("link", { name: "Add note" }).click();

  await page.getByRole("button", { name: "First night" }).click();
  await pickDay(page, night);
  await page.getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: "other" }).click();
  await page.getByLabel("From", { exact: true }).fill("22:00:00");
  await page.getByLabel("To", { exact: true }).fill("23:00:00");
  await expect(page.getByText(/^Optional\. .*, C[DS]T\.$/v)).toBeVisible();
  await page
    .getByRole("textbox", { name: "Body" })
    .fill("Synthetic note from the end-to-end test.");
  await page.getByRole("button", { name: "Save note" }).click();

  await expect(page).toHaveURL(/\/notes\/\d+$/v);
  const noteUrl = page.url();
  const row = page.getByRole("link", { name: /Synthetic note from the end-to-end test/v });
  await expect(row).toContainText("Sample");

  await page.goto(`/trends/night/${String(options.start)}/${String(night)}`);
  await expect(page.getByRole("link", { name: /AHI by night/v })).toHaveAccessibleName(
    /1 note[,.]/v,
  );

  const deleteNote = async (): Promise<void> => {
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete note" }).click();
    await expect(page.getByText("Note deleted")).toBeVisible();
    await expect(page.getByRole("heading", { name: "No notes yet" })).toBeVisible();
  };

  await page.goto(noteUrl);
  await deleteNote();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page).toHaveURL(noteUrl);
  await expect(row).toBeVisible();

  await deleteNote();
});

test("edits a note, opens its history, and puts the first text back", async ({ page }) => {
  const from = night.toZonedDateTime({ timeZone: "America/Chicago", plainTime: "22:00" });
  await page.goto(
    `/notes/new?night=${night.toString()}&from=${from.toInstant().toString()}&to=${from.add({ hours: 1 }).toInstant().toString()}`,
  );
  await page.getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: "other" }).click();
  const body = page.getByRole("textbox", { name: "Body" });
  await body.fill("The first synthetic text.");
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await body.fill("The second synthetic text.");
  await page.getByRole("button", { name: "Save note" }).click();

  await page.getByRole("button", { name: /^edited by/v }).click();
  await expect(page.locator("article ins")).toHaveText("second");
  await expect(page.locator("article del")).toHaveText("first");
  await page.getByRole("slider", { name: "Version" }).press("ArrowLeft");
  await page.getByRole("link", { name: "Edit from this version" }).click();
  await expect(body).toHaveValue("The first synthetic text.");
  await page.getByRole("button", { name: "Save note" }).click();

  await expect(page).toHaveURL(/\/notes\/\d+$/v);
  await expect(page.getByRole("article").getByText("The first synthetic text.")).toBeVisible();
});

test("a link with a night and a time range fills in the new note form", async ({ page }) => {
  const from = night.toZonedDateTime({ timeZone: "America/Chicago", plainTime: "22:10:05" });
  const range = `from=${from.toInstant().toString()}&to=${from.add({ seconds: 40 }).toInstant().toString()}`;
  await page.goto(`/notes/new?night=${night.toString()}&${range}`);

  await expect(
    page.getByText("The waveform viewer filled in the night and the time range."),
  ).toBeVisible();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("22:10:05");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("22:10:45");
  await expect(page.getByText(/^Optional\. .*, C[DS]T\.$/v)).toBeVisible();

  await page.getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: "other" }).click();
  await page.getByRole("textbox", { name: "Body" }).fill("Synthetic note from a waveform link.");
  await page.getByRole("button", { name: "Save note" }).click();

  // The router drops the link's params from the note's address.
  await expect(page).toHaveURL(/\/notes\/\d+$/v);
  const noteUrl = page.url();
  await expect(
    page
      .getByRole("main")
      .getByText(/10:10:05 PM/v)
      .first(),
  ).toBeVisible();

  // Picking a category leaves the link's params in the address, so the form still shows what the
  // person typed.
  await page.goto(`/notes/new?night=${night.toString()}&${range}`);
  await page.getByRole("textbox", { name: "Body" }).fill("A second synthetic note.");
  await page.getByRole("combobox", { name: "Categories" }).click();
  await page.getByRole("option", { name: "other" }).click();
  await expect(page).toHaveURL(
    ({ searchParams }) =>
      searchParams.get("category") === '["other"]' &&
      searchParams.get("night") === night.toString(),
  );
  // Role queries can't find the form while the options are open, so Escape closes them first.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Body" })).toHaveValue("A second synthetic note.");

  await page.goto(noteUrl);

  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete note" }).click();
  await expect(page.getByRole("heading", { name: "No notes yet" })).toBeVisible();
});

test("a link with a time that doesn't parse opens an empty form with a notice", async ({
  page,
}) => {
  await page.goto(`/notes/new?night=${night.toString()}&from=soon&to=later`);

  await expect(
    page.getByText("This link's night or time range isn't valid, so the form starts empty."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "First night" })).toHaveText("Pick a date");
});
