import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { NoteView } from "../../src/notes/NoteView.tsx";
import "../../src/styles/base.css";
import { ILLNESS_NOTE } from "../support/notes.ts";

it("shows the day a deleted note was deleted and renders no buttons", async () => {
  const note = {
    ...ILLNESS_NOTE,
    // 02:00 on Nov 20 in UTC is still Nov 19 in New York.
    deletedAt: Temporal.Instant.from("2026-11-20T02:00:00Z"),
  };
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <HomeZoneProvider value="America/New_York">
          <NoteView note={note} />
        </HomeZoneProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/notes/6"] }),
  });
  const screen = await render(<RouterProvider router={router} />);

  await expect.element(screen.getByText("This note was deleted on Nov 19, 2026.")).toBeVisible();
  expect(screen.container.querySelector("button")).toBeNull();
});
