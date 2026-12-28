import { useState } from "react";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ClauseRow, type ClauseRowProps } from "../../src/explore/ClauseRow.tsx";
import "../../src/styles/base.css";

const row = (props: Partial<ClauseRowProps> = {}): React.JSX.Element => (
  <ClauseRow
    chips={["COUNT", "P95(duration)"]}
    renderEditor={(index) => <p>Fields for {index}</p>}
    label="Calculations"
    max={10}
    noun="calculation"
    {...props}
  />
);

it("moves between chips with Tab and removes the focused chip on Delete", async () => {
  const onRemove = vi.fn<(index: number) => void>();
  await render(row({ onRemove }));

  // Three Tab presses move focus to the COUNT chip, its remove button, and then the P95 chip.
  await userEvent.keyboard("{Tab}{Tab}{Tab}{Delete}");

  expect(onRemove.mock.calls).toStrictEqual([[1]]);
});

it("opens a chip's editor on Enter, and the popover's Remove button removes the chip", async () => {
  const onRemove = vi.fn<(index: number) => void>();
  const screen = await render(row({ onRemove }));

  await userEvent.tab();
  await userEvent.keyboard("{Enter}");

  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT" })).toBeVisible();
  await expect.element(screen.getByText("Fields for 0")).toBeVisible();

  await screen.getByRole("button", { name: "Remove calculation" }).click();

  expect(onRemove.mock.calls).toStrictEqual([[0]]);
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
});

it("opens the editor for a new clause from the add button", async () => {
  const screen = await render(row());

  await screen.getByRole("button", { name: "Add calculation" }).click();

  await expect.element(screen.getByRole("dialog", { name: "Add calculation" })).toBeVisible();
  await expect.element(screen.getByText("Fields for 2")).toBeVisible();
});

/** Renders a row whose editor has a button that adds the clause MAX(duration). */
function AddingRow({ max = 10 }: { max?: number }): React.JSX.Element {
  const [chips, setChips] = useState(["COUNT"]);

  return row({
    chips,
    max,
    renderEditor: () => (
      <button
        onClick={() => {
          setChips([...chips, "MAX(duration)"]);
        }}
        type="button"
      >
        Choose MAX(duration)
      </button>
    ),
    onRemove: () => undefined,
  });
}

it("keeps the popover open on the new chip after the editor adds a clause", async () => {
  const screen = await render(<AddingRow />);

  await screen.getByRole("button", { name: "Add calculation" }).click();
  await screen.getByRole("button", { name: "Choose MAX(duration)" }).click();

  await expect.element(screen.getByRole("dialog", { name: "Edit MAX(duration)" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Remove calculation" })).toBeVisible();
});

it("moves focus to the new chip when the popover closes and the row is at the limit", async () => {
  const screen = await render(<AddingRow max={2} />);

  await screen.getByRole("button", { name: "Add calculation" }).click();
  await screen.getByRole("button", { name: "Choose MAX(duration)" }).click();
  await userEvent.keyboard("{Escape}");

  await expect
    .element(screen.getByRole("button", { name: "MAX(duration)", exact: true }))
    .toHaveFocus();
});

it("disables the add button at the limit", async () => {
  const screen = await render(row({ max: 2 }));
  const add = screen.getByRole("button", { name: "Add calculation" });

  await expect.element(add).toBeDisabled();
});

const ORDERS = ["COUNT", "P95(duration)", "type"];

/** Renders a row of order chips. Moving or removing a chip updates React state. */
function MovingRow({ start = ORDERS }: { start?: string[] }): React.JSX.Element {
  const [chips, setChips] = useState(start);

  return row({
    chips,
    noun: "order",
    onMove: (from, to) => {
      setChips(chips.toSpliced(from, 1).toSpliced(to, 0, ...chips.slice(from, from + 1)));
    },
    onRemove: (index) => {
      setChips(chips.toSpliced(index, 1));
    },
  });
}

it("keeps the popover open on a chip that the keyboard moves to the end, and focuses the chip when the popover closes", async () => {
  const screen = await render(<MovingRow />);

  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  const later = screen.getByRole("button", { name: "Move later" });
  const earlier = screen.getByRole("button", { name: "Move earlier" });

  // The popover focuses its first enabled control when it opens.
  await expect.element(earlier).toBeDisabled();
  await expect.element(later).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("Fields for 1")).toBeVisible();
  await expect.element(later).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("Fields for 2")).toBeVisible();
  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT" })).toBeVisible();
  await expect.element(later).toBeDisabled();
  await expect.element(earlier).toHaveFocus();

  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "COUNT", exact: true })).toHaveFocus();
});

it("moves a chip with the Left and Right arrow keys while a move button has focus", async () => {
  const screen = await render(<MovingRow />);
  const later = screen.getByRole("button", { name: "Move later" });
  const earlier = screen.getByRole("button", { name: "Move earlier" });

  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  // The popover focuses its first enabled control when it opens.
  await expect.element(earlier).toBeDisabled();
  await expect.element(later).toHaveFocus();

  await userEvent.keyboard("{ArrowRight}");
  await expect.element(screen.getByText("Fields for 1")).toBeVisible();

  await userEvent.keyboard("{ArrowRight}");
  await expect.element(screen.getByText("Fields for 2")).toBeVisible();
  await expect.element(earlier).toHaveFocus();

  // The chip is already last, so pressing Right again doesn't move it.
  await userEvent.keyboard("{ArrowRight}{ArrowLeft}");
  await expect.element(screen.getByText("Fields for 1")).toBeVisible();
  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT" })).toBeVisible();
});

it("keeps the popover under a chip that moves past a wider chip", async () => {
  // Below 640 px, the popover is as wide as the page.
  await page.viewport(1280, 800);
  const screen = await render(<MovingRow />);
  const getLeft = (element: Element | null): number =>
    Math.round(element?.getBoundingClientRect().left ?? Number.NaN);

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();
  await screen.getByRole("button", { name: "Move later" }).click();
  await screen.getByRole("button", { name: "Move later" }).click();

  const chip = screen.getByRole("button", { name: "COUNT", exact: true }).element();

  expect(chip.parentElement?.nextElementSibling).toBeNull();
  await expect
    .poll(() => getLeft(document.querySelector("[data-slot=popover-content]")))
    .toBe(getLeft(chip));
});

it("hides the move buttons when the row has one chip", async () => {
  const screen = await render(row({ chips: ["COUNT"], onMove: () => undefined }));

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();

  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Move later" })).not.toBeInTheDocument();
});

it("focuses the previous chip when the popover's Remove button removes the last chip", async () => {
  const screen = await render(<MovingRow />);

  await screen.getByRole("button", { name: "type", exact: true }).click();
  await screen.getByRole("button", { name: "Remove order" }).click();

  await expect
    .element(screen.getByRole("button", { name: "P95(duration)", exact: true }))
    .toHaveFocus();
});

it("focuses the next chip when the popover's Remove button removes a chip that the reader just moved", async () => {
  const screen = await render(<MovingRow />);

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();
  await screen.getByRole("button", { name: "Move later" }).click();
  await screen.getByRole("button", { name: "Remove order" }).click();

  await expect.element(screen.getByRole("button", { name: "type", exact: true })).toHaveFocus();
});

it("focuses the add button when the popover's Remove button removes the only chip", async () => {
  const screen = await render(<MovingRow start={["COUNT"]} />);

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();
  await screen.getByRole("button", { name: "Remove order" }).click();

  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Add order" })).toHaveFocus();
});

it("moves focus to the add button when Delete removes the only chip", async () => {
  const screen = await render(<MovingRow start={["COUNT"]} />);

  await userEvent.tab();
  await userEvent.keyboard("{Delete}");

  await expect.element(screen.getByRole("button", { name: "Add order" })).toHaveFocus();
});
