import type { QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { Builder } from "../../src/explore/Builder.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const events = (calculations: unknown[]): QuerySpec =>
  querySpec({ v: 1, dataset: "events", nights: { last: 30 }, calculations });

/** Renders the builder with its draft in React state, as the explorer page holds it. */
function Harness({ start }: { start: QuerySpec }): React.JSX.Element {
  const [draft, setDraft] = useState(start);

  return (
    <>
      <Builder draft={draft} onChange={setDraft} onRun={() => undefined} />
      <output>{JSON.stringify(draft.calculations)}</output>
    </>
  );
}

it("adds a percentile from the metric columns, and the new chip shows the column's unit", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await screen.getByRole("button", { name: "Add calculation" }).click();
  await screen.getByRole("button", { name: "Choose an operation Operation" }).click();
  await screen.getByRole("option", { name: "P95" }).click();
  await screen.getByRole("combobox", { name: "Column" }).click();

  // P95 takes a metric column, and the events dataset has `duration`. The option's name is all of its text.
  await expect
    .element(screen.getByRole("option"))
    .toHaveAccessibleName(
      "duration s How long the event lasted. The duration is empty for hypopneas and arousals because the machine doesn't time them.",
    );

  await screen.getByRole("option").click();

  await expect.element(screen.getByRole("row", { name: "P95(duration) · s" })).toBeVisible();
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

  await screen.getByRole("row", { name: "P95(duration) · s" }).click();
  await screen.getByRole("button", { name: "P95 Operation" }).click();
  await screen.getByRole("option", { name: "AVG" }).click();

  await expect.element(screen.getByRole("row", { name: "AVG(duration) · s" })).toBeVisible();
});

it("keeps the chip's calculation until the new operation has a column", async () => {
  const screen = await render(
    <Harness start={events([{ op: "COUNT" }, { op: "P95", column: "duration" }])} />,
  );

  await screen.getByRole("row", { name: "COUNT" }).click();
  await screen.getByRole("button", { name: "COUNT Operation" }).click();
  await screen.getByRole("option", { name: "COUNT_DISTINCT" }).click();

  await expect.element(screen.getByRole("combobox", { name: "Column" })).toHaveValue("");
  await expect.element(screen.getByRole("row", { name: "COUNT" })).toBeVisible();
});

it("disables COUNT for a new calculation when the query has a COUNT", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await screen.getByRole("button", { name: "Add calculation" }).click();
  await screen.getByRole("button", { name: "Choose an operation Operation" }).click();

  await expect
    .element(screen.getByRole("option", { name: "COUNT", exact: true }))
    .toHaveAttribute("aria-disabled", "true");
});

it("hides the remove buttons while the only calculation is a COUNT", async () => {
  const screen = await render(<Harness start={events([{ op: "COUNT" }])} />);

  await screen.getByRole("row", { name: "COUNT" }).click();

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

  await expect.element(screen.getByRole("row", { name: "COUNT" })).toBeVisible();
});
