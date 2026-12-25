import { listFilters } from "@airway/contract/query/condition";
import type { QuerySpec } from "@airway/contract/query/spec";
import { useState } from "react";
import { I18nProvider } from "react-aria-components";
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

/**
 * Renders the editor for the first filter, keeps the draft in React state, and prints its filters.
 * The editor's fields use `locale`.
 */
function Harness({
  start,
  locale = "en-US",
}: {
  start: QuerySpec;
  locale?: string;
}): React.JSX.Element {
  const [draft, setDraft] = useState(start);

  return (
    <I18nProvider locale={locale}>
      <HomeZoneProvider value="America/New_York">
        <FilterEditor path={[0]} onChange={setDraft} spec={draft} />
        <output>{JSON.stringify(listFilters(draft.where))}</output>
      </HomeZoneProvider>
    </I18nProvider>
  );
}

type Screen = Awaited<ReturnType<typeof render>>;

async function chooseColumn(screen: Screen, name: string): Promise<void> {
  await screen.getByRole("combobox", { name: "Column" }).fill(name);
  await screen.getByRole("option", { name: new RegExp(`^${name}`, "v") }).click();
}

async function chooseOperator(screen: Screen, label: string): Promise<void> {
  await screen.getByRole("button", { name: /Operator$/v }).click();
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
  await expect.element(screen.getByRole("button", { name: "= Operator" })).toBeVisible();

  await screen.getByRole("button", { name: /Value$/v }).click();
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

  await screen.getByRole("button", { name: /Values$/v }).click();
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

  await expect.element(screen.getByRole("button", { name: "Choose a value Value" })).toBeVisible();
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

  // The switch's input is under its track, so the test clicks the label.
  await screen.getByText("True").click();

  await expect.element(screen.getByRole("switch", { name: "False" })).toBeVisible();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"outside_mask_on","op":"=","value":false}]');
});

it("puts a typed date in the draft", async () => {
  const screen = await render(<Harness start={spec("nights")} />);

  await chooseColumn(screen, "night");
  await chooseOperator(screen, "≤");
  await screen.getByRole("spinbutton", { name: /^month/v }).click();
  await userEvent.keyboard("12012026");

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent('[{"column":"night","op":"<=","value":"2026-12-01"}]');
});

it.each([
  { locale: "en-US", first: /^month/v, keys: "12022026020000a" },
  { locale: "en-GB", first: /^day/v, keys: "02122026020000" },
])(
  "in $locale, puts a typed time in the draft with the home zone's offset",
  async ({ locale, first, keys }) => {
    const screen = await render(<Harness locale={locale} start={spec("events")} />);

    await chooseColumn(screen, "ts");
    await chooseOperator(screen, "<");
    await screen.getByRole("spinbutton", { name: first }).click();
    await userEvent.keyboard(keys);

    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent('[{"column":"ts","op":"<","value":"2026-12-02T02:00:00-05:00"}]');
  },
);

it.each([
  { locale: "en-US", clock: "PM", zone: "EST" },
  { locale: "en-GB", clock: "14", zone: "GMT-5" },
])(
  "shows a link's time in the home zone, formatted for $locale",
  async ({ locale, clock, zone }) => {
    const screen = await render(
      <Harness
        locale={locale}
        start={spec("events", [{ column: "ts", op: "<", value: "2026-12-02T19:30:15Z" }])}
      />,
    );

    await expect.element(screen.getByText(clock, { exact: true })).toBeVisible();
    await expect.element(screen.getByText("30", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("15", { exact: true })).toBeVisible();
    await expect.element(screen.getByText(zone, { exact: true })).toBeVisible();
  },
);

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

it("removes a number from a list when Backspace is pressed on its chip", async () => {
  const screen = await render(
    <Harness start={spec("events", [{ column: "hour_of_night", op: "in", value: [2, 3, 4] }])} />,
  );

  // A click at the chip's center lands on its × button, so the test clicks the chip's left edge.
  await screen.getByRole("row", { name: "3" }).click({ position: { x: 4, y: 4 } });
  await userEvent.keyboard("{Backspace}");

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
