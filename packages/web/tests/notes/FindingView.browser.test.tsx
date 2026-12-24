import type { Note } from "@airway/contract/api/procedures";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { render, type RenderResult } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { FindingView } from "../../src/notes/FindingView.tsx";
import "../../src/styles/base.css";
import { GROUPS_SNAPSHOT } from "../support/findings.ts";
import { FINDING_NOTE } from "../support/notes.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Renders the finding's page for `note` in a router that also has the short link's route. */
async function renderFinding(note: Note): Promise<RenderResult> {
  const root = createRootRoute({
    component: () => (
      <HomeZoneProvider value="America/New_York">
        <FindingView
          note={note}
          shortCode="0123456789"
          snapshot={GROUPS_SNAPSHOT}
          outdated={false}
          markers={[]}
          markersError={null}
          busy={false}
          onDelete={vi.fn()}
          onRestore={vi.fn()}
          onOpenHistory={vi.fn()}
        />
      </HomeZoneProvider>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "s/$code" })]),
    history: createMemoryHistory({ initialEntries: [`/notes/${String(note.id)}`] }),
  });

  return await render(<RouterProvider router={router} />);
}

it("links to the query in the explorer, copies the page's link, and shows the snapshot", async () => {
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await renderFinding(FINDING_NOTE);

  await expect
    .element(screen.getByRole("link", { name: "Open in explorer" }))
    .toHaveAttribute("href", "/s/0123456789");
  await expect.element(screen.getByRole("heading", { name: "Results" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Edit" })).toBeVisible();

  await screen.getByRole("button", { name: "Copy link" }).click();

  await expect.element(screen.getByText("Link copied")).toBeVisible();
  expect(write.mock.calls).toStrictEqual([[`${window.location.origin}/notes/7`]]);
});

it("shows the explorer link, the copy button, and the snapshot for a deleted finding", async () => {
  const screen = await renderFinding({
    ...FINDING_NOTE,
    deletedAt: Temporal.Instant.from("2026-12-03T15:00:00Z"),
  });

  await expect.element(screen.getByRole("button", { name: "Restore" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Open in explorer" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy link" })).toBeVisible();
  await expect.element(screen.getByRole("gridcell", { name: "1,204" })).toBeVisible();
});
