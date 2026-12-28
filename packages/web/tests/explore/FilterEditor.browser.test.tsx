import { listFilters } from "@airway/contract/query/condition";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { FilterEditor } from "../../src/explore/FilterEditor.tsx";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const spec = (dataset: string, filters: unknown[] = []): QuerySpec =>
  querySpec({
    v: 2,
    dataset,
    nights: { last: 7 },
    ...(filters.length === 0 ? {} : { where: { and: filters } }),
  });

/** Renders the editor for the first filter, keeps the draft in React state, and prints its filters. */
function Harness({ start }: { start: QuerySpec }): React.JSX.Element {
  const [draft, setDraft] = useState(start);

  return (
    <HomeZoneProvider value="America/New_York">
      <FilterEditor path={[0]} onChange={setDraft} spec={draft} />
      <output>{JSON.stringify(listFilters(draft.where))}</output>
    </HomeZoneProvider>
  );
}

type Screen = Awaited<ReturnType<typeof render>>;

async function chooseColumn(screen: Screen, name: string): Promise<void> {
  await screen.getByRole("combobox", { name: "Column" }).fill(name);
  await screen.getByRole("option", { name: new RegExp(`^${name}`, "v") }).click();
}

async function chooseOperator(screen: Screen, label: string): Promise<void> {
  await screen.getByRole("combobox", { name: "Operator" }).click();
  await screen.getByRole("option", { name: label, exact: true }).click();
}

it("labels a number's field with the display unit and puts the typed number in the draft", async () => {
  const screen = await render(<Harness start={spec("samples")} />);

  await chooseColumn(screen, "leak");
  await chooseOperator(screen, ">");
  await screen.getByRole("textbox", { name: "Value (L/min)" }).fill("24");
  await userEvent.keyboard("{Tab}");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"leak","op":">","value":24}]');
});

it("selects = for a chosen column and puts a fixed value's registry spelling in the draft", async () => {
  const screen = await render(<Harness start={spec("events")} />);

  await chooseColumn(screen, "type");
  await expect
    .element(screen.getByRole("combobox", { name: "Operator" }))
    .toMatchTextContent(/^=/v);

  await screen.getByRole("combobox", { name: "Value", exact: true }).click();
  await screen.getByRole("option", { name: "Obstructive apnea" }).click();

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"type","op":"=","value":"obstructive_apnea"}]');
});

it("keeps the value as a list of one when the operator changes to in, and adds a second value", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ column: "type", op: "=", value: "hypopnea" }])} />,
  );

  await chooseOperator(screen, "in");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"type","op":"in","value":["hypopnea"]}]');

  await screen.getByRole("combobox", { name: "Values" }).click();
  await screen.getByRole("option", { name: "Central apnea" }).click();

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"type","op":"in","value":["hypopnea","central_apnea"]}]');
});

it("keeps the first value of a list when the operator changes from not in to ≠", async () => {
  const screen = await render(
    <Harness
      start={spec("events", [{ column: "type", op: "not-in", value: ["arousal", "hypopnea"] }])}
    />,
  );

  await chooseOperator(screen, "≠");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"type","op":"!=","value":"arousal"}]');
});

it("hides the value input for exists and puts the filter in the draft", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ column: "duration", op: ">=", value: 10 }])} />,
  );

  await chooseOperator(screen, "exists");

  await expect.element(screen.getByRole("textbox", { name: "Value (s)" })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"duration","op":"exists"}]');
});

it("clears the value and leaves the draft as it was when another column is chosen", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ column: "duration", op: ">=", value: 10 }])} />,
  );

  await chooseColumn(screen, "type");

  await expect
    .element(screen.getByRole("combobox", { name: "Value", exact: true }))
    .toMatchTextContent("Choose a value");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"duration","op":">=","value":10}]');
});

it("sets a new yes/no filter to true, and the switch changes it to false", async () => {
  const screen = await render(<Harness start={spec("events")} />);

  await chooseColumn(screen, "outside_mask_on");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"outside_mask_on","op":"=","value":true}]');

  await screen.getByText("True").click();

  await expect.element(screen.getByRole("switch", { name: "False" })).toBeVisible();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"outside_mask_on","op":"=","value":false}]');
});

it("puts a date picked in the calendar in the draft", async () => {
  const screen = await render(
    <Harness start={spec("nights", [{ column: "night", op: "<=", value: "2026-12-01" }])} />,
  );

  await screen.getByRole("button", { name: "Value" }).click();
  await screen.getByRole("button", { name: /Dec 2, 2026/v }).click();

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"night","op":"<=","value":"2026-12-02"}]');
});

it("puts a typed time in the draft with the home zone's offset", async () => {
  const screen = await render(<Harness start={spec("events")} />);

  await chooseColumn(screen, "ts");
  await chooseOperator(screen, "<");
  await screen.getByLabelText("Value").fill("2026-12-02T02:00:00");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"ts","op":"<","value":"2026-12-02T02:00:00-05:00"}]');
});

it("shows a link's time in the home zone", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ column: "ts", op: "<", value: "2026-12-02T19:30:15Z" }])} />,
  );

  await expect.element(screen.getByLabelText("Value")).toHaveValue("2026-12-02T14:30:15");
});

it("adds a whole number to a list on Enter and when focus leaves the field, and ignores a repeat", async () => {
  const screen = await render(<Harness start={spec("events")} />);

  await chooseColumn(screen, "hour_of_night");
  await chooseOperator(screen, "in");
  await screen.getByRole("textbox", { name: "Add a value" }).click();
  await userEvent.keyboard("2{Enter}");
  await expect.element(screen.getByRole("textbox", { name: "Add a value" })).toHaveValue("");

  await userEvent.keyboard("2{Enter}3{Tab}");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"hour_of_night","op":"in","value":[2,3]}]');
});

it("removes a number from a list when its chip's remove button is pressed", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ column: "hour_of_night", op: "in", value: [2, 3, 4] }])} />,
  );

  await screen.getByRole("button", { name: "Remove 3" }).click();

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"hour_of_night","op":"in","value":[2,4]}]');
});

it("disables the field at 50 numbers", async () => {
  const fifty = Array.from({ length: 50 }, (_, index) => index);
  const screen = await render(
    <Harness start={spec("events", [{ column: "hour_of_night", op: "in", value: fifty }])} />,
  );

  await expect.element(screen.getByRole("textbox", { name: "Add a value" })).toBeDisabled();
});
