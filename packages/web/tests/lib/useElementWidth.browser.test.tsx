import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { useElementWidth } from "../../src/lib/useElementWidth.ts";

/** Renders a box of `width` pixels and the width that the hook measures for it. */
function Measured({ width }: { width: number }): React.JSX.Element {
  const [ref, measured] = useElementWidth<HTMLDivElement>();

  return (
    <div ref={ref} style={{ width }}>
      {measured === null ? "unmeasured" : `${String(measured)} px`}
    </div>
  );
}

it("measures the element's width, and reports a new width after the element resizes", async () => {
  const screen = await render(<Measured width={640} />);

  await expect.element(screen.getByText("640 px")).toBeVisible();

  await screen.rerender(<Measured width={480} />);

  await expect.element(screen.getByText("480 px")).toBeVisible();
});
