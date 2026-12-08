import type { QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { HavingEditor } from "../../src/explore/HavingEditor.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const spec = (dataset: string, calculations: unknown[], havings: unknown[] = []): QuerySpec =>
  querySpec({ v: 1, dataset, nights: { last: 7 }, calculations, havings });

/** Renders the editor for the first having, keeps the draft in React state, and prints its havings. */
function Harness({ start }: { start: QuerySpec }): React.JSX.Element {
  const [draft, setDraft] = useState(start);

  return (
    <HomeZoneProvider value="America/New_York">
      <HavingEditor index={0} onChange={setDraft} spec={draft} />
      <output>{JSON.stringify(draft.havings)}</output>
    </HomeZoneProvider>
  );
}

type Screen = Awaited<ReturnType<typeof render>>;

async function choose(screen: Screen, field: string, option: string): Promise<void> {
  await screen.getByRole("button", { name: new RegExp(`${field}$`, "v") }).click();
  await screen.getByRole("option", { name: option, exact: true }).click();
}

it("starts a new having on the first calculation and >, and puts the typed number in the draft", async () => {
  const screen = await render(
    <Harness start={spec("samples", [{ op: "AVG", column: "leak" }, { op: "COUNT" }])} />,
  );

  await expect.element(screen.getByRole("button", { name: "AVG(leak) Calculation" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "> Operator" })).toBeVisible();
  await expect.element(screen.getByRole("status")).toHaveTextContent("[]");

  await screen.getByRole("textbox", { name: "Value (L/min)" }).fill("24");
  await userEvent.keyboard("{Tab}");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"calculate_op":"AVG","column":"leak","op":">","value":24}]');

  await choose(screen, "Operator", "≤");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"calculate_op":"AVG","column":"leak","op":"<=","value":24}]');
});

it("labels a count's field without a unit", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ op: "COUNT_DISTINCT", column: "duration" }])} />,
  );

  await expect.element(screen.getByRole("textbox", { name: "Value", exact: true })).toBeVisible();
});

it("for MAX of a time column, puts the typed time in the draft as text with the home zone's offset", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ op: "COUNT" }, { op: "MAX", column: "ts" }])} />,
  );

  await choose(screen, "Calculation", "MAX(ts)");
  await choose(screen, "Operator", "<");
  await screen.getByRole("spinbutton", { name: /^month/v }).click();
  await userEvent.keyboard("12022026020000a");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(
      '[{"calculate_op":"MAX","column":"ts","op":"<","value":"2026-12-02T02:00:00-05:00"}]',
    );
});

it("clears the value and leaves the draft as it was when the new calculation returns a date", async () => {
  const screen = await render(
    <Harness
      start={spec(
        "events",
        [{ op: "COUNT" }, { op: "MAX", column: "night" }],
        [{ calculate_op: "COUNT", op: ">", value: 5 }],
      )}
    />,
  );

  await expect.element(screen.getByRole("textbox", { name: "Value" })).toHaveValue("5");

  await choose(screen, "Calculation", "MAX(night)");

  await expect.element(screen.getByRole("textbox", { name: "Value" })).not.toBeInTheDocument();
  // An empty date field shows a placeholder in each segment.
  await expect.element(screen.getByText("mm", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"calculate_op":"COUNT","op":">","value":5}]');
});

it("clears the number when the new calculation returns a value in another unit", async () => {
  const screen = await render(
    <Harness
      start={spec(
        "events",
        [{ op: "P95", column: "duration" }, { op: "COUNT" }],
        [{ calculate_op: "P95", column: "duration", op: ">", value: 30 }],
      )}
    />,
  );

  await choose(screen, "Calculation", "COUNT");

  await expect.element(screen.getByRole("textbox", { name: "Value", exact: true })).toHaveValue("");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"calculate_op":"P95","column":"duration","op":">","value":30}]');
});

it("shows a count's decimal value as written", async () => {
  const screen = await render(
    <Harness
      start={spec("events", [{ op: "COUNT" }], [{ calculate_op: "COUNT", op: ">", value: 12.5 }])}
    />,
  );

  await expect.element(screen.getByRole("textbox", { name: "Value" })).toHaveValue("12.5");
});

it("keeps the number when the new calculation returns the same kind of value in the same unit", async () => {
  const screen = await render(
    <Harness
      start={spec(
        "events",
        [
          { op: "P95", column: "duration" },
          { op: "AVG", column: "duration" },
        ],
        [{ calculate_op: "P95", column: "duration", op: ">", value: 30 }],
      )}
    />,
  );

  await choose(screen, "Calculation", "AVG(duration)");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"calculate_op":"AVG","column":"duration","op":">","value":30}]');
});
