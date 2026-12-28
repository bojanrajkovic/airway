import type { QuerySpec } from "@airway/contract/query/spec";
import type { Granularity } from "@airway/contract/registry/define";
import { useState } from "react";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { NightsRow } from "../../src/explore/NightsRow.tsx";
import "../../src/styles/base.css";
import { querySpec } from "../support/results.ts";

const samples = (nights: unknown, granularity = "auto"): QuerySpec =>
  querySpec({ v: 2, dataset: "samples", nights, granularity });

/** Renders the row with its draft in React state and shows the draft's nights as JSON. */
function Harness({ start }: { start: QuerySpec }): React.JSX.Element {
  const [draft, setDraft] = useState(start);
  const [resetStep, setResetStep] = useState<Granularity | null>(null);

  return (
    <>
      <NightsRow
        draft={draft}
        imported={{
          first: Temporal.PlainDate.from("2026-10-24"),
          last: Temporal.PlainDate.from("2026-12-02"),
        }}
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
    .element(screen.getByRole("button", { name: "Last 30 nights" }))
    .toHaveAttribute("aria-pressed", "true");

  await screen.getByRole("button", { name: "Last 90 nights" }).click();

  await expect.element(screen.getByText('{"last":90}')).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Last 90 nights" }))
    .toHaveAttribute("aria-pressed", "true");
});

it("shows the dates that a preset covers, ending at last night", async () => {
  const screen = await render(<Harness start={samples({ last: 7 })} />);
  await expect
    .element(screen.getByRole("button", { name: "Dates: Nov 26 – Dec 2, 2026" }))
    .toBeVisible();
});

it("leaves every preset unselected for a range of 14 nights", async () => {
  const screen = await render(<Harness start={samples({ last: 14 })} />);

  for (const count of [7, 30, 90]) {
    await expect
      .element(screen.getByRole("button", { name: `Last ${String(count)} nights` }))
      .toHaveAttribute("aria-pressed", "false");
  }
});

it("says which step a longer range replaced with Auto", async () => {
  const screen = await render(<Harness start={samples({ last: 7 }, "30s")} />);

  await screen.getByRole("button", { name: "Last 30 nights" }).click();

  await expect
    .element(screen.getByText("Step changed to Auto because a 30s step covers at most 7 nights."))
    .toBeVisible();
});

it("sets the shown dates, moved inside the imported nights, when Custom is pressed", async () => {
  const screen = await render(<Harness start={samples({ last: 90 })} />);

  await screen.getByRole("button", { name: "Custom" }).click();

  await expect.element(screen.getByText('{"from":"2026-10-24","to":"2026-12-02"}')).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Custom" }))
    .toHaveAttribute("aria-pressed", "true");
});

it("sends a range picked in the calendar to the draft", async () => {
  const screen = await render(<Harness start={samples({ last: 30 })} />);

  await screen.getByRole("button", { name: "Dates: Nov 3 – Dec 2, 2026" }).click();
  await screen
    .getByRole("grid")
    .getByRole("button", { name: /Dec 2, 2026/v })
    .click();

  // The first click picks one end, so the draft doesn't change until the second click.
  await expect.element(screen.getByText('{"last":30}')).toBeVisible();

  await screen
    .getByRole("grid")
    .getByRole("button", { name: /Dec 1, 2026/v })
    .click();

  await expect.element(screen.getByText('{"from":"2026-12-01","to":"2026-12-02"}')).toBeVisible();
  await expect.element(screen.getByRole("grid")).not.toBeInTheDocument();
});

it("says which nights are imported when a range of two dates reaches outside them", async () => {
  const screen = await render(
    <Harness start={samples({ from: "2026-09-03", to: "2026-12-02" })} />,
  );

  await expect
    .element(screen.getByText("The imported nights are Oct 24 – Dec 2, 2026."))
    .toBeVisible();
});

it("shows a preset's dates without an error when they reach outside the imported nights", async () => {
  const screen = await render(<Harness start={samples({ last: 90 })} />);

  await expect
    .element(screen.getByRole("button", { name: "Dates: Sep 4 – Dec 2, 2026" }))
    .toBeVisible();
  await expect.element(screen.getByText(/^The imported nights are/v)).not.toBeInTheDocument();
});
