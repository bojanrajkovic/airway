import { expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { WhenVisible } from "../../src/components/WhenVisible.tsx";

it("renders a child below the fold when the page scrolls to it, and still renders it after scrolling back up", async () => {
  await page.viewport(400, 600);
  const screen = await render(
    <>
      <WhenVisible height={100}>
        <p>Near</p>
      </WhenVisible>
      <div style={{ height: 3000 }} />
      <WhenVisible height={100}>
        <p>Far</p>
      </WhenVisible>
    </>,
  );

  await expect.element(screen.getByText("Near")).toBeInTheDocument();
  await expect.element(screen.getByText("Far")).not.toBeInTheDocument();

  window.scrollTo(0, document.body.scrollHeight);
  await expect.element(screen.getByText("Far")).toBeInTheDocument();

  window.scrollTo(0, 0);
  await expect.element(screen.getByText("Far")).toBeInTheDocument();
});
