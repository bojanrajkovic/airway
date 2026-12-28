import { Adjustment, EventType } from "@airway/contract/derived/values";
import { expect, it } from "vitest";
import { render, type RenderResult } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { EventsInView, type EventsInViewProps } from "../../src/waveform/EventsInView.tsx";
import "../../src/styles/base.css";
import { at, OVERVIEW, stretch } from "../support/waveform.ts";

async function renderEvents(props: Partial<EventsInViewProps> = {}): Promise<RenderResult> {
  return await render(
    <HomeZoneProvider value="America/New_York">
      <EventsInView events={OVERVIEW.events} range={stretch("03:12:00", "03:17:00")} {...props} />
    </HomeZoneProvider>,
  );
}

/** Returns the text of each cell in each body row of the table. */
const rowTexts = (screen: RenderResult): string[][] =>
  [...screen.container.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
  );

it("lists each event in the range with its time, type, and length", async () => {
  const screen = await renderEvents();

  await expect.element(screen.getByRole("heading", { name: "Events in view" })).toBeVisible();
  await expect.element(screen.getByRole("grid", { name: "Events in view" })).toBeVisible();
  expect(rowTexts(screen)).toStrictEqual([
    ["3:13:10 AM EST", "Obstructive apnea", "14 s"],
    ["3:15:30 AM EST", "Hypopnea", "–"],
  ]);
});

it("lists only the events that overlap the range", async () => {
  const screen = await renderEvents({ range: stretch("03:13:20", "03:14:00") });

  await expect.element(screen.getByRole("grid")).toBeVisible();
  expect(rowTexts(screen)).toStrictEqual([["3:13:10 AM EST", "Obstructive apnea", "14 s"]]);
});

it("adds the reasons that an event was outside the therapy or doesn't count", async () => {
  const screen = await renderEvents({
    events: [
      {
        ts: at("03:14:00"),
        type: EventType.CentralApnea,
        duration: Temporal.Duration.from({ seconds: 11 }),
        outsideMaskOn: true,
        excludedBy: Adjustment.HoseDisconnected,
      },
    ],
  });

  await expect.element(screen.getByRole("grid")).toBeVisible();
  expect(rowTexts(screen)).toStrictEqual([
    ["3:14:00 AM EST", "Central apnea · mask off · hose disconnected", "11 s"],
  ]);
});

it('shows "No events in view." when no event overlaps the range', async () => {
  const screen = await renderEvents({ range: stretch("03:20:00", "03:25:00") });

  await expect.element(screen.getByText("No events in view.")).toBeVisible();
  await expect.element(screen.getByRole("grid")).not.toBeInTheDocument();
});
