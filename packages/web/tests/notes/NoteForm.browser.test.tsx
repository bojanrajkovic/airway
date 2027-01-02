import type { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { NoteForm } from "../../src/notes/NoteForm.tsx";
import { type NoteFormValues, toFormValues } from "../../src/notes/noteInput.ts";
import type { InstantRange } from "../../src/notes/toInstantRange.ts";
import { ILLNESS_NOTE } from "../support/notes.ts";
import "../../src/styles/base.css";

const FILLED: NoteFormValues = {
  firstNight: Temporal.PlainDate.from("2026-11-24"),
  lastNight: null,
  datePrecision: DatePrecision.Day,
  category: NoteCategory.Illness,
  from: Temporal.PlainTime.from("03:13:30"),
  to: Temporal.PlainTime.from("03:14:10"),
  body: "Mask leak while Robin turned over.",
};

type OnSubmit = (input: AddNote | Pick<AddNote, "body">) => void;
type Rendered = { screen: Awaited<ReturnType<typeof render>>; onSubmit: OnSubmit };

async function renderForm(
  initial: NoteFormValues,
  fields: "all" | "body" = "all",
  storedRange: InstantRange | null = null,
): Promise<Rendered> {
  const onSubmit = vi.fn<OnSubmit>();
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <HomeZoneProvider value="America/New_York">
          <NoteForm
            title="Add note"
            fields={fields}
            initial={initial}
            notice={null}
            pending={false}
            serverMessage={null}
            storedRange={storedRange}
            onSubmitStart={vi.fn()}
            onSubmit={onSubmit}
            onCancel={vi.fn()}
          />
        </HomeZoneProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/notes/new"] }),
  });

  return { screen: await render(<RouterProvider router={router} />), onSubmit };
}

it("shows each error after an invalid submit and focuses the first invalid field", async () => {
  const { screen, onSubmit } = await renderForm({
    ...FILLED,
    lastNight: Temporal.PlainDate.from("2026-11-20"),
    category: null,
    to: null,
    body: "  ",
  });

  await screen.getByRole("button", { name: "Save note" }).click();

  await expect
    .element(screen.getByText("The last night can't be before the first night."))
    .toBeVisible();
  await expect.element(screen.getByText("Choose a category.")).toBeVisible();
  await expect.element(screen.getByText("Enter both times, or leave both empty.")).toBeVisible();
  await expect.element(screen.getByText("Write the note's body.")).toBeVisible();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Last night (optional)" }).element(),
  );
  expect(onSubmit).not.toHaveBeenCalled();
});

it("sends the 1st of the month and no time range for a note dated to the month", async () => {
  const { screen, onSubmit } = await renderForm(FILLED);

  await screen.getByText("Month", { exact: true }).click();

  await expect.element(screen.getByText("Dated to November 2026")).toBeVisible();
  await expect.element(screen.getByText("From", { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Save note" }).click();
  expect(onSubmit).toHaveBeenCalledWith({
    firstNight: Temporal.PlainDate.from("2026-11-01"),
    lastNight: null,
    datePrecision: DatePrecision.Month,
    startsAt: null,
    endsAt: null,
    category: NoteCategory.Illness,
    body: "Mask leak while Robin turned over.",
  });
});

it("sends a finding note's body alone and disables its other fields", async () => {
  const { screen, onSubmit } = await renderForm(
    { ...FILLED, category: NoteCategory.Finding, body: "Hypopneas cluster after 03:00." },
    "body",
  );

  await expect.element(screen.getByRole("radio", { name: "Day" })).toBeDisabled();
  await screen.getByRole("button", { name: "Save note" }).click();
  expect(onSubmit).toHaveBeenCalledWith({ body: "Hypopneas cluster after 03:00." });
});

it("keeps a stored range that starts after the first night when only the body changes", async () => {
  // An agent stored 23:00 on Sep 16 to 03:00 on Sep 17 on a note for Sep 14 to 20. From and To
  // alone would give Sep 14 at 23:00 to Sep 21 at 03:00.
  const stored: InstantRange = {
    startsAt: Temporal.Instant.from("2026-09-17T03:00:00Z"),
    endsAt: Temporal.Instant.from("2026-09-17T07:00:00Z"),
  };
  const note = {
    ...ILLNESS_NOTE,
    firstNight: Temporal.PlainDate.from("2026-09-14"),
    lastNight: Temporal.PlainDate.from("2026-09-20"),
    ...stored,
  };
  const { screen, onSubmit } = await renderForm(
    toFormValues(note, "America/New_York"),
    "all",
    stored,
  );

  await expect
    .element(screen.getByText("Optional. Wed, Sep 16, EDT to Thu, Sep 17, EDT."))
    .toBeVisible();
  await screen.getByRole("textbox", { name: "Body" }).fill("Travel week, different bedroom.");
  await screen.getByRole("button", { name: "Save note" }).click();
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ ...stored, body: "Travel week, different bedroom." }),
  );
});
