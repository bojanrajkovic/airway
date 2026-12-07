import type { QuerySpec } from "@airway/contract/query/spec";
import type { Granularity } from "@airway/contract/registry/define";
import { useState } from "react";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { NightsRow } from "../../src/explore/NightsRow.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const samples = (nights: unknown, granularity = "auto"): QuerySpec =>
  querySpec({ v: 1, dataset: "samples", nights, granularity });

/** Renders the row with its draft in React state and shows the draft's nights as JSON. */
function Harness({ start }: { start: QuerySpec }): React.JSX.Element {
  const [draft, setDraft] = useState(start);
  const [resetStep, setResetStep] = useState<Granularity | null>(null);

  return (
    <>
      <NightsRow
        draft={draft}
        lastNight={Temporal.PlainDate.from("2026-12-02")}
        onChange={(ranged) => {
          setDraft(ranged.spec);
          setResetStep(ranged.resetStep);
        }}
        resetStep={resetStep}
      />
      <output>{JSON.stringify(draft.nights)}</output>
    </>
  );
}

it("writes the most recent 90 nights to the draft when the 90 preset is pressed", async () => {
  const screen = await render(<Harness start={samples({ last: 30 })} />);

  await expect
    .element(screen.getByRole("radio", { name: "Last 30 nights" }))
    .toHaveAttribute("aria-checked", "true");

  await screen.getByRole("radio", { name: "Last 90 nights" }).click();

  await expect.element(screen.getByText('{"last":90}')).toBeVisible();
  await expect
    .element(screen.getByRole("radio", { name: "Last 90 nights" }))
    .toHaveAttribute("aria-checked", "true");
});

it("shows the dates that a preset covers, ending at last night", async () => {
  const screen = await render(<Harness start={samples({ last: 7 })} />);
  const dates = screen.getByRole("group", { name: "Dates" });

  await expect.element(dates).toHaveTextContent("11/26/2026–12/2/2026");
});

it("leaves every preset unselected for a range of 14 nights", async () => {
  const screen = await render(<Harness start={samples({ last: 14 })} />);

  for (const count of [7, 30, 90]) {
    await expect
      .element(screen.getByRole("radio", { name: `Last ${String(count)} nights` }))
      .toHaveAttribute("aria-checked", "false");
  }
});

it("says which step a longer range replaced with Auto", async () => {
  const screen = await render(<Harness start={samples({ last: 7 }, "30s")} />);

  await screen.getByRole("radio", { name: "Last 30 nights" }).click();

  await expect
    .element(screen.getByText("Step changed to Auto because a 30s step covers at most 7 nights."))
    .toBeVisible();
});
