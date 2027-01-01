import type { QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { beforeEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Builder } from "../../src/explore/Builder.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const events = (calculations: unknown[], breakdowns: string[] = []): QuerySpec =>
  querySpec({ v: 2, dataset: "events", nights: { last: 30 }, calculations, breakdowns });

/**
 * Renders the builder with its draft in React state, as the explorer page holds it. When the
 * builder calls `onRun`, the harness shows the limit and the nights of the draft at that moment.
 */
function Harness({ start }: { start: QuerySpec }): React.JSX.Element {
  const [draft, setDraft] = useState(start);
  const [ran, setRan] = useState<number | null>(null);
  const [ranNights, setRanNights] = useState("");

  return (
    <HomeZoneProvider value="America/New_York">
      <Builder
        draft={draft}
        imported={{
          first: Temporal.PlainDate.from("2026-10-24"),
          last: Temporal.PlainDate.from("2026-12-02"),
        }}
        lastNight={Temporal.PlainDate.from("2026-12-02")}
        onChange={setDraft}
        onRun={() => {
          setRan(draft.limit);
          setRanNights(JSON.stringify(draft.nights));
        }}
      />
      <output>{JSON.stringify(draft.calculations)}</output>
      {ran === null ? null : <p>Ran with limit {ran}</p>}
      {ran === null ? null : <p>Ran over {ranNights}</p>}
    </HomeZoneProvider>
  );
}

// Each test starts 1280 px wide, where the builder shows its rows.
beforeEach(async () => {
  await page.viewport(1280, 800);
});

it("replaces the rows with a summary below 640 px until the Edit button is pressed", async () => {
  await page.viewport(390, 844);
  const screen = await render(
    <Harness start={events([{ op: "COUNT" }, { op: "P95", column: "duration" }], ["type"])} />,
  );

  await expect
    .element(screen.getByText("COUNT, P95(duration) of events by type, last 30 nights"))
    .toBeVisible();
  // Role locators skip hidden elements, so the assertion checks that the locator is empty.
  await expect
    .element(screen.getByRole("button", { name: "Add calculation" }))
    .not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Edit" }).click();

  await expect.element(screen.getByRole("button", { name: "Add calculation" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Done" }))
    .toHaveAttribute("aria-expanded", "true");
});

it("keeps showing the rows after a page that started at 640 px or wider narrows below 640 px", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await page.viewport(390, 844);

  await expect.element(screen.getByRole("button", { name: "Done" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Add calculation" })).toBeVisible();
});

it("adds a calculation and removes it with the keyboard", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  // Three Tab presses move focus to the Dataset select, the COUNT chip, and then the add button.
  await userEvent.keyboard("{Tab}{Tab}{Tab}{Enter}");
  await expect.element(screen.getByRole("dialog", { name: "Add calculation" })).toBeVisible();

  // The popover focuses the Operation select when it opens.
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("option", { name: "MAX" })).toBeVisible();
  await userEvent.keyboard("MAX{Enter}");

  // The list closes with a transition. Focus returns to the Operation select when the transition ends.
  await expect.element(screen.getByRole("combobox", { name: "Operation" })).toHaveFocus();

  await userEvent.keyboard("{Tab}dur{ArrowDown}{Enter}");
  await expect
    .element(screen.getByRole("button", { name: "MAX(duration) · s", exact: true }))
    .toBeVisible();

  // With the column list closed, the first Escape clears the Column box's text and the second
  // closes the popover.
  await expect.element(screen.getByRole("listbox")).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("combobox", { name: "Column" })).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  // The closed popover returns focus to the add button.
  await expect.element(screen.getByRole("button", { name: "Add calculation" })).toHaveFocus();

  // Two Shift+Tab presses move focus to the new chip's remove button and then to the chip.
  await userEvent.keyboard("{Shift>}{Tab}{Tab}{/Shift}{Delete}");
  await expect
    .element(screen.getByRole("button", { name: "MAX(duration) · s", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("status")).toHaveTextContent('[{"op":"COUNT"}]');
});

it("adds a percentile from the metric columns, and the new chip shows the column's unit", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await screen.getByRole("button", { name: "Add calculation" }).click();
  await screen.getByRole("combobox", { name: "Operation" }).click();
  await screen.getByRole("option", { name: "P95" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();

  // P95 takes a metric column, and the events dataset has `duration`. The option's name is all of its text.
  await expect
    .element(screen.getByRole("option"))
    .toHaveAccessibleName(
      "duration s How long the event lasted. The duration is empty for hypopneas and arousals because the machine doesn't time them.",
    );

  await screen.getByRole("option").click();

  await expect
    .element(screen.getByRole("button", { name: "P95(duration) · s", exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("dialog", { name: "Edit P95(duration) · s" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"op":"COUNT"},{"op":"P95","column":"duration"}]');
});

it("keeps the column when the new operation can use it", async () => {
  const screen = await render(
    <Harness start={events([{ op: "COUNT" }, { op: "P95", column: "duration" }])} />,
  );

  await screen.getByRole("button", { name: "P95(duration) · s", exact: true }).click();
  await screen.getByRole("combobox", { name: "Operation" }).click();
  await screen.getByRole("option", { name: "AVG" }).click();

  await expect
    .element(screen.getByRole("button", { name: "AVG(duration) · s", exact: true }))
    .toBeVisible();
});

it("keeps the chip's calculation until the new operation has a column", async () => {
  const screen = await render(
    <Harness start={events([{ op: "COUNT" }, { op: "P95", column: "duration" }])} />,
  );

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();
  await screen.getByRole("combobox", { name: "Operation" }).click();
  await screen.getByRole("option", { name: "COUNT_DISTINCT" }).click();

  await expect.element(screen.getByRole("combobox", { name: "Column" })).toHaveValue("");
  await expect.element(screen.getByRole("button", { name: "COUNT", exact: true })).toBeVisible();
});

it("disables COUNT for a new calculation when the query has a COUNT", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await screen.getByRole("button", { name: "Add calculation" }).click();
  await screen.getByRole("combobox", { name: "Operation" }).click();

  await expect
    .element(screen.getByRole("option", { name: "COUNT", exact: true }))
    .toHaveAttribute("aria-disabled", "true");
});

it("hides the remove buttons while the only calculation is a COUNT", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();

  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Remove COUNT" }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Remove calculation" }))
    .not.toBeInTheDocument();
});

it("replaces the only calculation with a COUNT when its chip is removed", async () => {
  const screen = await render(<Harness start={events([{ op: "MAX", column: "duration" }])} />);

  await screen.getByRole("button", { name: "Remove MAX(duration) · s" }).click();

  await expect.element(screen.getByRole("button", { name: "COUNT", exact: true })).toBeVisible();
});

it("adds a breakdown and closes its editor when a column is chosen", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["source"])} />);

  await screen.getByRole("button", { name: "Add breakdown" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();

  // The list leaves out `source`, which the query already breaks down by.
  await expect.element(screen.getByRole("option", { name: "source" })).not.toBeInTheDocument();

  await screen.getByRole("option", { name: "type What kind of event it is." }).click();

  await expect.element(screen.getByRole("button", { name: "type", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
});

it("disables the add button when the query has three breakdowns", async () => {
  const screen = await render(
    <Harness start={events([{ op: "COUNT" }], ["type", "source", "session"])} />,
  );

  await expect.element(screen.getByRole("button", { name: "Add breakdown" })).toBeDisabled();
});

it("adds an order by a breakdown as descending, and the toggle changes its direction", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["type"])} />);

  await expect.element(screen.getByText("Groups rank by COUNT, descending")).toBeVisible();

  await screen.getByRole("button", { name: "Add order" }).click();
  await screen.getByRole("combobox", { name: "Sort by" }).click();
  await screen.getByRole("option", { name: "type" }).click();

  await expect
    .element(screen.getByRole("button", { name: "type, descending", exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByText("Groups rank by COUNT, descending"))
    .not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Ascending" }).click();

  await expect
    .element(screen.getByRole("button", { name: "type, ascending", exact: true }))
    .toBeVisible();
});

it("focuses the COUNT chip that replaces the only calculation when its popover's Remove button is pressed", async () => {
  const screen = await render(<Harness start={events([{ op: "P95", column: "duration" }])} />);

  await screen.getByRole("button", { name: "P95(duration) · s", exact: true }).click();
  await screen.getByRole("button", { name: "Remove calculation" }).click();

  await expect.element(screen.getByRole("button", { name: "COUNT", exact: true })).toHaveFocus();
});

it("swaps two orders when the reader presses Move earlier in the second order's popover", async () => {
  const start = querySpec({
    v: 2,
    dataset: "events",
    nights: { last: 30 },
    calculations: [{ op: "COUNT" }],
    breakdowns: ["type"],
    orders: [
      { op: "COUNT", order: "descending" },
      { column: "type", order: "ascending" },
    ],
  });
  const screen = await render(<Harness start={start} />);

  await screen.getByRole("button", { name: "type, ascending", exact: true }).click();
  await screen.getByRole("button", { name: "Move earlier" }).click();
  await userEvent.keyboard("{Escape}");

  await expect
    .element(screen.getByRole("group", { name: "Order" }))
    .toHaveTextContent("type, ascendingCOUNT, descending");
});

it("keeps the limit when the Limit field is emptied, and caps a larger number at 1,000", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["type"])} />);
  const limit = screen.getByRole("textbox", { name: "Limit" });

  await limit.fill("");
  await userEvent.tab();

  await expect.element(limit).toHaveValue("100");

  await limit.fill("5000");
  await userEvent.tab();

  await expect.element(limit).toHaveValue("1,000");
});

it("runs with the limit typed in the Limit field when Shift+Enter is pressed there", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["type"])} />);

  await screen.getByRole("textbox", { name: "Limit" }).fill("50");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");

  await expect.element(screen.getByText("Ran with limit 50")).toBeVisible();
});

it("shows the Order row and the Limit field once the query has a breakdown", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await expect.element(screen.getByRole("button", { name: "Add order" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("textbox", { name: "Limit" })).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Add breakdown" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();
  await screen.getByRole("option", { name: "type What kind of event it is." }).click();

  await expect.element(screen.getByRole("button", { name: "Add order" })).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "Limit" })).toBeVisible();
});

it("shows the Having row once the query has a breakdown, and shows a chip for a new having", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await expect.element(screen.getByRole("button", { name: "Add having" })).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Add breakdown" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();
  await screen.getByRole("option", { name: "type What kind of event it is." }).click();
  await screen.getByRole("button", { name: "Add having" }).click();
  await screen.getByRole("textbox", { name: "Value" }).fill("5");
  // Enter adds the having and keeps focus in the field. Tab would move focus out of the popover, and the popover would close.
  await userEvent.keyboard("{Enter}");

  await expect
    .element(screen.getByRole("button", { name: "COUNT > 5", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT > 5" })).toBeVisible();
});

it("shows the Having row for a query with a having and no breakdowns, until the reader removes the having", async () => {
  const screen = await render(
    <Harness
      start={querySpec({
        v: 2,
        dataset: "events",
        nights: { last: 30 },
        havings: [{ calculate_op: "COUNT", op: ">", value: 5 }],
      })}
    />,
  );

  await screen.getByRole("button", { name: "Remove COUNT > 5" }).click();

  await expect.element(screen.getByRole("button", { name: "Add having" })).not.toBeInTheDocument();
});

it.each(["the chip", "the popover"])(
  "moves focus to Add breakdown when the reader uses %s to remove the only having from a query without breakdowns",
  async (from) => {
    const screen = await render(
      <Harness
        start={querySpec({
          v: 2,
          dataset: "events",
          nights: { last: 30 },
          havings: [{ calculate_op: "COUNT", op: ">", value: 5 }],
        })}
      />,
    );

    if (from === "the chip") {
      await screen.getByRole("button", { name: "Remove COUNT > 5" }).click();
    } else {
      await screen.getByRole("button", { name: "COUNT > 5", exact: true }).click();
      await screen.getByRole("button", { name: "Remove having" }).click();
    }

    await expect.element(screen.getByRole("button", { name: "Add breakdown" })).toHaveFocus();
  },
);

it("removes the add button when every calculation and breakdown has an order", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["type"])} />);

  for (const target of ["COUNT", "type"]) {
    await screen.getByRole("button", { name: "Add order" }).click();
    await screen.getByRole("combobox", { name: "Sort by" }).click();
    await screen.getByRole("option", { name: target }).click();
    // The list closes with a transition. Focus returns to the select when the transition ends.
    await expect.element(screen.getByRole("combobox", { name: "Sort by" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  }

  await expect.element(screen.getByRole("button", { name: "Add order" })).not.toBeInTheDocument();
  // The add button unmounts once the popover closes, so focus moves to the new order's chip.
  await expect
    .element(screen.getByRole("button", { name: "type, descending", exact: true }))
    .toHaveFocus();
});

it("focuses the Calculations row's COUNT chip when removing a calculation hides the Order row's add button", async () => {
  const screen = await render(
    <Harness start={events([{ op: "COUNT" }, { op: "P95", column: "duration" }], ["type"])} />,
  );

  for (const target of ["COUNT", "type"]) {
    await screen.getByRole("button", { name: "Add order" }).click();
    await screen.getByRole("combobox", { name: "Sort by" }).click();
    await screen.getByRole("option", { name: target }).click();
    await expect.element(screen.getByRole("combobox", { name: "Sort by" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  }

  await screen.getByRole("button", { name: "Remove P95(duration) · s" }).click();
  await expect.element(screen.getByRole("button", { name: "Add order" })).not.toBeInTheDocument();
  // A focus move from the Order row would run in the next animation frame, so the test waits two frames.
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);

  await expect.element(screen.getByRole("button", { name: "COUNT", exact: true })).toHaveFocus();
});

it("moves focus to the new chip when adding the third breakdown disables the add button", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["source", "session"])} />);

  await screen.getByRole("button", { name: "Add breakdown" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();
  await screen.getByRole("option", { name: "type What kind of event it is." }).click();

  await expect.element(screen.getByRole("button", { name: "type", exact: true })).toHaveFocus();
});

it("opens another row's editor with a click while an editor is open", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }], ["type"])} />);
  await screen.getByRole("button", { name: "type", exact: true }).click();
  await expect.element(screen.getByRole("dialog", { name: "Edit type" })).toBeVisible();

  await screen.getByRole("button", { name: "COUNT", exact: true }).click();

  await expect.element(screen.getByRole("dialog", { name: "Edit type" })).not.toBeInTheDocument();
  // The first editor moves focus when it closes, which would close the second editor if focus went
  // back to the first chip. The wait gives that time to happen.
  await new Promise((resolve) => setTimeout(resolve, 500));
  await expect.element(screen.getByRole("dialog", { name: "Edit COUNT" })).toBeVisible();
});
