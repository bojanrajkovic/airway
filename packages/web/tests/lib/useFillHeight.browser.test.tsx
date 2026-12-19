import { afterEach, beforeEach, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { useFillHeight } from "../../src/lib/useFillHeight.ts";
import "../../src/styles/base.css";

/** Renders `above` pixels of content, then a box with the height that the hook returns. */
function Filled({ above, base }: { above: number; base: number }): React.JSX.Element {
  const [ref, height] = useFillHeight<HTMLDivElement>(base);

  return (
    <>
      <div style={{ height: above }} />
      <div ref={ref} style={{ height }}>
        {`${String(height)} px`}
      </div>
    </>
  );
}

// The test page sets the body's minimum height to the window's height. The hook measures the body's
// height, and in the app the body is only as tall as its content, so each test removes the minimum.
beforeEach(() => {
  document.body.style.minHeight = "0";
});

afterEach(() => {
  document.body.style.minHeight = "";
});

it("fills the window's height below the other content", async () => {
  const screen = await render(<Filled above={100} base={50} />);

  await expect.element(screen.getByText(`${String(window.innerHeight - 100)} px`)).toBeVisible();
});

it("returns the base height when the space below the other content is smaller", async () => {
  const screen = await render(<Filled above={window.innerHeight - 20} base={50} />);

  await expect.element(screen.getByText("50 px")).toBeVisible();
});
