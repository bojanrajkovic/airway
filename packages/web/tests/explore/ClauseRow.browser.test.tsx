import { useState } from "react";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ClauseRow, type ClauseRowProps } from "../../src/explore/ClauseRow.tsx";
import "../../src/styles/base.css";

const row = (props: Partial<ClauseRowProps> = {}): React.JSX.Element => (
  <ClauseRow
    chips={["COUNT", "P95(duration)"]}
    renderEditor={(index) => <p>Fields for {index}</p>}
    label="Calculations"
    max={10}
    noun={{ one: "calculation", many: "calculations" }}
    {...props}
  />
);

it("moves between chips with the arrow keys and removes the focused chip on Delete", async () => {
  const onRemove = vi.fn<(index: number) => void>();
  await render(row({ onRemove }));

  await userEvent.tab();
  await userEvent.keyboard("{ArrowRight}{Delete}");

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

it("moves focus to the add button when Delete removes the only chip", async () => {
  const screen = await render(row({ chips: ["COUNT"], onRemove: () => undefined }));

  await userEvent.tab();
  await userEvent.keyboard("{Delete}");

  await expect.element(screen.getByRole("button", { name: "Add calculation" })).toHaveFocus();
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

  await expect.element(screen.getByRole("row", { name: "MAX(duration)" })).toHaveFocus();
});

it("disables the add button at the limit and describes it with the count", async () => {
  const screen = await render(row({ max: 2 }));
  const add = screen.getByRole("button", { name: "Add calculation" });

  await expect.element(add).toBeDisabled();
  await expect.element(add).toHaveAccessibleDescription("2 of 2 calculations");
});
