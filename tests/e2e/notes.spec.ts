import { syntheticOptions, lastNight } from "./server.ts";
import { expect, test } from "./fixtures.ts";

const night = lastNight();
const options = syntheticOptions();

// The other specs read the same database, so this spec starts with an empty notes list and leaves
// it empty.
test("adds a note, finds its trends marker, deletes it, and restores it with Undo", async ({
  page,
}) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "No notes yet" })).toBeVisible();
  await page.getByRole("link", { name: "Add note" }).click();

  await page.getByRole("spinbutton", { name: /^month, First night/v }).click();
  await page.keyboard.type(
    `${String(night.month).padStart(2, "0")}${String(night.day).padStart(2, "0")}${String(night.year)}`,
  );
  await page.getByRole("button", { name: /Category/v }).click();
  await page.getByRole("option", { name: "other" }).click();
  await page.getByRole("spinbutton", { name: /^hour, From/v }).click();
  await page.keyboard.type("100000p");
  await page.getByRole("spinbutton", { name: /^hour, To/v }).click();
  await page.keyboard.type("110000p");
  await expect(page.getByText(/, 10:00:00 PM C[DS]T$/v)).toBeVisible();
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
