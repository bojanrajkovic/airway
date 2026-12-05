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
import { NoteForm, type NoteFormProps } from "../../src/notes/NoteForm.tsx";
import type { NoteFormValues } from "../../src/notes/noteInput.ts";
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

type Rendered = { screen: Awaited<ReturnType<typeof render>>; onSubmit: NoteFormProps["onSubmit"] };

async function renderForm(initial: NoteFormValues): Promise<Rendered> {
  const onSubmit = vi.fn<NoteFormProps["onSubmit"]>();
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <HomeZoneProvider value="America/New_York">
          <NoteForm
            title="Add note"
            initial={initial}
            pending={false}
            serverMessage={null}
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
  expect(document.activeElement?.closest(".react-aria-DatePicker")?.textContent).toContain(
    "Last night",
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
