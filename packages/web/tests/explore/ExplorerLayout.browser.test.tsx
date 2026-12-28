import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { useState } from "react";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ExplorerLayout } from "../../src/explore/ExplorerLayout.tsx";
import "../../src/styles/base.css";

/** Renders the layout with a paragraph as the side panel's content, and keeps its open state. */
function Layout(): React.JSX.Element {
  const [open, setOpen] = useState(false);

  return (
    <ExplorerLayout
      current="builder"
      actions={null}
      editor={null}
      onPanelOpenChange={setOpen}
      panel={<p>Panel content</p>}
      panelLabel="Rows and history"
      panelOpen={open}
      results={null}
    />
  );
}

/** Renders the layout at /explore. */
async function renderLayout(): ReturnType<typeof render> {
  const router = createRouter({
    routeTree: createRootRoute({ component: Layout }),
    history: createMemoryHistory({ initialEntries: ["/explore"] }),
  });

  return await render(<RouterProvider router={router} />);
}

it("renders the panel in an aside at 1280 px and omits the Rows and history button", async () => {
  await page.viewport(1280, 800);
  const screen = await renderLayout();

  await expect
    .element(screen.getByRole("complementary", { name: "Rows and history" }))
    .toBeVisible();
  await expect.element(screen.getByText("Panel content")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Rows and history" }))
    .not.toBeInTheDocument();
});

it("opens the panel in a dialog at 800 px, and Escape closes the dialog and returns focus to the button", async () => {
  await page.viewport(800, 800);
  const screen = await renderLayout();
  const open = screen.getByRole("button", { name: "Rows and history" });

  await expect.element(screen.getByText("Panel content")).not.toBeInTheDocument();
  await open.click();
  await expect
    .element(screen.getByRole("dialog", { name: "Rows and history" }).getByText("Panel content"))
    .toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(open).toHaveFocus();
});
