import type { Condition } from "@airway/contract/query/condition";
import { useState } from "react";
import { beforeEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { FilterRow } from "../../src/explore/FilterRow.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const session = (value: number): object => ({ column: "session", op: "=", value });
const [a, b, c, d] = [session(1), session(2), session(3), session(4)];

/** Renders the row with its draft in React state, and shows the draft's condition as JSON. */
function Harness({ where }: { where?: object }): React.JSX.Element {
  const [draft, setDraft] = useState(
    querySpec({ v: 2, dataset: "events", nights: { last: 30 }, where }),
  );

  return (
    <HomeZoneProvider value="America/New_York">
      <FilterRow draft={draft} onChange={setDraft} runRequests={0} />
      <output>{describeCondition(draft.where)}</output>
    </HomeZoneProvider>
  );
}

/** Writes a condition on the session column with each filter as its value, such as `(1 or 2)`. */
function describeCondition(where: Condition | undefined): string {
  if (where === undefined) {
    return "none";
  }

  if ("and" in where) {
    return `(${where.and.map(describeCondition).join(" and ")})`;
  }

  return "or" in where
    ? `(${where.or.map(describeCondition).join(" or ")})`
    : String("value" in where ? where.value : where.op);
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

it("groups two of three filters when the reader presses the word between them, and changes the group's word back on a second press", async () => {
  const screen = await render(<Harness where={{ and: [a, b, c] }} />);

  await screen.getByRole("button", { name: "and, change to or" }).nth(1).click();
  await expect.element(screen.getByRole("status")).toHaveTextContent("(1 and (2 or 3))");

  await screen.getByRole("button", { name: "or, change to and" }).click();
  await expect.element(screen.getByRole("status")).toHaveTextContent("(1 and (2 and 3))");
});

it("disables a word whose change would nest a fourth level", async () => {
  const screen = await render(<Harness where={{ and: [a, { or: [b, { and: [a, c, d] }] }] }} />);
  const words = screen.getByRole("button", { name: "and, change to or" });

  await expect.element(words.nth(0)).toBeEnabled();
  await expect.element(words.nth(1)).toBeDisabled();
});

it("moves focus through the chips, their remove buttons, and the words when the reader presses Tab", async () => {
  const screen = await render(<Harness where={{ and: [a, b] }} />);

  await userEvent.tab();
  await expect
    .element(screen.getByRole("button", { name: "session = 1", exact: true }))
    .toHaveFocus();
  await userEvent.tab();
  await expect.element(screen.getByRole("button", { name: "Remove session = 1" })).toHaveFocus();
  await userEvent.tab();
  await expect.element(screen.getByRole("button", { name: "and, change to or" })).toHaveFocus();
  await userEvent.tab();
  await expect
    .element(screen.getByRole("button", { name: "session = 2", exact: true }))
    .toHaveFocus();
  await userEvent.tab();
  await userEvent.tab();
  await expect.element(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
});

it("changes only the edited filter when that filter is inside brackets", async () => {
  const screen = await render(<Harness where={{ and: [a, { or: [b, c] }] }} />);

  await screen.getByRole("button", { name: "session = 2", exact: true }).click();
  await screen.getByRole("textbox", { name: "Value" }).fill("7");
  await userEvent.tab();

  await expect.element(screen.getByRole("status")).toHaveTextContent("(1 and (7 or 3))");
});

it("adds a filter inside brackets, moves the popover under the new chip, and focuses that chip when the popover closes", async () => {
  const screen = await render(<Harness where={{ and: [a, { or: [b, c] }] }} />);

  await screen.getByRole("button", { name: "Add filter inside these brackets" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();
  await screen.getByRole("option", { name: /^session/v }).click();
  await screen.getByRole("textbox", { name: "Value" }).fill("9");
  await userEvent.keyboard("{Enter}");

  await expect.element(screen.getByRole("status")).toHaveTextContent("(1 and (2 or 3 or 9))");

  const dialog = screen.getByRole("dialog", { name: "Edit session = 9" });
  const chip = screen.getByRole("button", { name: "session = 9", exact: true });
  const leftOf = (element: Element | null): number =>
    Math.round(element?.getBoundingClientRect().left ?? 0);

  await expect
    .poll(() => Math.abs(leftOf(dialog.element()) - leftOf(chip.element())))
    .toBeLessThan(2);

  await userEvent.keyboard("{Escape}");
  await expect.element(chip).toHaveFocus();
});

it("moves a filter into the brackets after it, and focuses its chip when the popover closes", async () => {
  const screen = await render(<Harness where={{ and: [a, d, { or: [b, c] }] }} />);

  await screen.getByRole("button", { name: "session = 1", exact: true }).click();
  await screen.getByRole("button", { name: "Move later" }).click();
  await screen.getByRole("button", { name: "Move later" }).click();

  await expect.element(screen.getByRole("status")).toHaveTextContent("(4 and (1 or 2 or 3))");

  await userEvent.keyboard("{Escape}");
  await expect
    .element(screen.getByRole("button", { name: "session = 1", exact: true }))
    .toHaveFocus();
});

it("focuses the next chip after Delete, the previous chip when the last one is deleted, and the add button when the row is empty", async () => {
  const screen = await render(<Harness where={{ and: [a, { or: [b, c] }] }} />);

  await userEvent.tab();
  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("(2 or 3)");
  await expect
    .element(screen.getByRole("button", { name: "session = 2", exact: true }))
    .toHaveFocus();

  await userEvent.keyboard("{Tab}{Tab}{Tab}{Delete}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("2");
  await expect
    .element(screen.getByRole("button", { name: "session = 2", exact: true }))
    .toHaveFocus();

  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByRole("button", { name: "Add filter" })).toHaveFocus();
});

it("disables both kinds of add button when the query has 20 filters", async () => {
  const many = Array.from({ length: 19 }, (_, index) => session(index + 2));
  const screen = await render(<Harness where={{ and: [a, { or: many }] }} />);

  await expect
    .element(screen.getByRole("button", { name: "Add filter", exact: true }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Add filter inside these brackets" }))
    .toBeDisabled();
});
