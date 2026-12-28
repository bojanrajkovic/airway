import { SummaryStep } from "@airway/contract/api/summary";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { createApi, type Api } from "../../src/api/trpc.ts";
import "../../src/styles/base.css";
import { NightPicker } from "../../src/trends/NightPicker.tsx";
import { buildMonthQuery } from "../../src/trends/queries.ts";
import { rangeSummary } from "../support/summaries.ts";

const date = (iso: string): Temporal.PlainDate => Temporal.PlainDate.from(iso);
const NIGHT = date("2030-02-12");
const FIRST = date("2030-01-10");
const LAST = date("2030-03-05");
const JAN = { step: SummaryStep.Night, from: date("2030-01-01"), to: date("2030-01-31") };
const FEB = { step: SummaryStep.Night, from: date("2030-02-01"), to: date("2030-02-28") };

/** Returns a client whose cache has figures for Feb 11 and Jan 20, and whose requests all fail. */
function apiWithDots(): Api {
  const api = createApi(async () => await Promise.reject(new TypeError("Failed to fetch")));

  for (const [month, day] of [
    [JAN, "2030-01-20"],
    [FEB, "2030-02-11"],
  ] as const) {
    api.queryClient.setQueryData(
      buildMonthQuery(api.trpc, month.from).queryKey,
      rangeSummary(month, (start) =>
        start.equals(date(day)) ? { values: { ahi: 2 }, samplePercentiles: null } : null,
      ),
    );
  }

  return api;
}

type OpenCalendar = {
  screen: Awaited<ReturnType<typeof render>>;
  onPick: ReturnType<typeof vi.fn<(night: Temporal.PlainDate) => void>>;
};

const openCalendar = async (api = apiWithDots()): Promise<OpenCalendar> => {
  const onPick = vi.fn<(night: Temporal.PlainDate) => void>();
  const screen = await render(
    <NightPicker api={api} first={FIRST} lastNight={LAST} night={NIGHT} onPick={onPick} />,
  );
  await screen.getByRole("button", { name: "Tue, Feb 12 → Wed, Feb 13" }).click();

  return { screen, onPick };
};

/** Returns whether the table cell that contains `day` has a dot. */
const hasDot = (day: Element): boolean => {
  const cell = day.closest("td");

  return cell !== null && getComputedStyle(cell, "::after").width === "4px";
};

describe("NightPicker", () => {
  it("marks the nights that have figures, including after the reader changes the month", async () => {
    const { screen } = await openCalendar();

    expect(hasDot(screen.getByRole("button", { name: "Mon, Feb 11, 2030" }).element())).toBe(true);
    expect(hasDot(screen.getByRole("button", { name: "Sun, Feb 10, 2030" }).element())).toBe(false);

    await screen.getByRole("button", { name: "Go to the Previous Month" }).click();

    await expect.element(screen.getByRole("grid", { name: "January 2030" })).toBeVisible();
    expect(hasDot(screen.getByRole("button", { name: "Sun, Jan 20, 2030" }).element())).toBe(true);
  });

  it("disables the days and months before the first imported night and after last night", async () => {
    const { screen } = await openCalendar();

    await screen.getByRole("button", { name: "Go to the Next Month" }).click();
    await expect.element(screen.getByRole("button", { name: "Tue, Mar 5, 2030" })).toBeEnabled();
    await expect.element(screen.getByRole("button", { name: "Wed, Mar 6, 2030" })).toBeDisabled();
    await expect
      .element(screen.getByRole("button", { name: "Go to the Next Month" }))
      .toHaveAttribute("aria-disabled", "true");

    await screen.getByRole("button", { name: "Go to the Previous Month" }).click();
    await screen.getByRole("button", { name: "Go to the Previous Month" }).click();
    await expect.element(screen.getByRole("button", { name: "Wed, Jan 9, 2030" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Thu, Jan 10, 2030" })).toBeEnabled();
    await expect
      .element(screen.getByRole("button", { name: "Go to the Previous Month" }))
      .toHaveAttribute("aria-disabled", "true");
  });

  it("calls `onPick` and closes when the request for the dots has failed", async () => {
    const { screen, onPick } = await openCalendar(
      createApi(async () => await Promise.reject(new TypeError("Failed to fetch"))),
    );

    await screen.getByRole("button", { name: "Sun, Feb 10, 2030" }).click();

    expect(onPick).toHaveBeenCalledExactlyOnceWith(date("2030-02-10"));
    await expect.element(screen.getByRole("grid")).not.toBeInTheDocument();
  });

  it("closes without calling `onPick` when the reader clicks the night that the page already shows", async () => {
    const { screen, onPick } = await openCalendar();

    await screen.getByRole("button", { name: "Tue, Feb 12, 2030, selected" }).click();

    await expect.element(screen.getByRole("grid")).not.toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
  });
});
