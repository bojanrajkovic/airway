import type { LastNightSummary } from "@airway/contract/api/summary";
import { Adjustment } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { LastNightCard } from "../../src/trends/LastNightCard.tsx";
import "../../src/styles/base.css";

const NIGHT = Temporal.PlainDate.from("2030-01-01");
// 15:00 in New York on the day after the night. The browser runs in Asia/Tokyo, where it's 05:00.
const DEADLINE = Temporal.Instant.from("2030-01-02T20:00:00Z");

const renderCard = async (lastNight: LastNightSummary): ReturnType<typeof render> =>
  await render(
    <HomeZoneProvider value="America/New_York">
      <LastNightCard lastNight={lastNight} />
    </HomeZoneProvider>,
  );

describe("LastNightCard", () => {
  it("shows an arrived night's numbers in display units", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      adjustments: [],
      values: {
        usage: 432,
        ahi: 2.4,
        oai: 1.5,
        cai: 0.6,
        hi: 0.3,
        leak_p95: 14.2,
        mask_pressure_p95: 10.8,
        mask_pressure_p50: 9.4,
        sessions: 2,
        longest_stretch: 271,
      },
    });

    await expect.element(screen.getByText("Tue, Jan 1 → Wed, Jan 2")).toBeVisible();
    await expect.element(screen.getByText("7h 12m")).toBeVisible();
    await expect.element(screen.getByText("2.4")).toBeVisible();
    await expect.element(screen.getByText("Obstructive")).toBeVisible();
    await expect.element(screen.getByText("14.2 L/min")).toBeVisible();
    await expect.element(screen.getByText("10.80 cmH₂O")).toBeVisible();
    await expect.element(screen.getByText("Pressure P95 · median 9.40")).toBeVisible();
    await expect.element(screen.getByText("4h 31m")).toBeVisible();
    await expect.element(screen.getByText("Unclassified")).not.toBeInTheDocument();
  });

  it("shows both AHIs on a night with an adjustment, and explains the difference", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      values: { usage: 432, ahi: 6, adjusted_ahi: 6.1 },
      adjustments: [{ adjustment: Adjustment.HoseDisconnected, minutes: 0.5, events: [] }],
    });

    await expect.element(screen.getByText("6.0/6.1")).toBeVisible();
    await screen.getByRole("button", { name: "How the AHI was adjusted" }).click();

    await expect.element(screen.getByText("Hose disconnected")).toBeVisible();
    await expect.element(screen.getByText("−30 s")).toBeVisible();
    await expect.element(screen.getByText("Adjusted AHI")).toBeVisible();
  });

  it("explains a missing adjusted AHI", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      values: { usage: 5, ahi: 6, adjusted_ahi: null },
      adjustments: [{ adjustment: Adjustment.HoseDisconnected, minutes: 4.5, events: [] }],
    });

    await expect.element(screen.getByText("6.0/–")).toBeVisible();
    await screen.getByRole("button", { name: "How the AHI was adjusted" }).click();

    await expect.element(screen.getByText("Too little usage left for an AHI")).toBeVisible();
  });

  it("shows only the machine's AHI on a night without adjustments", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      values: { usage: 432, ahi: 6, adjusted_ahi: 6 },
      adjustments: [],
    });

    await expect.element(screen.getByText("AHI", { exact: true })).toBeVisible();
    await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
  });

  it("adds the unclassified apnea index when it is above 0", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      adjustments: [],
      values: { usage: 432, ahi: 2.7, oai: 1.5, cai: 0.6, hi: 0.3, uai: 0.3 },
    });

    await expect.element(screen.getByText("Unclassified")).toBeVisible();
  });

  it("leaves out an unclassified apnea index of 0", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      adjustments: [],
      values: { usage: 432, ahi: 2.4, oai: 1.5, cai: 0.6, hi: 0.3, uai: 0 },
    });

    await expect.element(screen.getByText("Hypopnea")).toBeVisible();
    await expect.element(screen.getByText("Unclassified")).not.toBeInTheDocument();
  });

  it("shows an en dash for a null value", async () => {
    const screen = await renderCard({
      night: NIGHT,
      status: "arrived",
      arrivedAt: Temporal.Instant.from("2030-01-02T12:00:00Z"),
      adjustments: [],
      values: { usage: 432 },
    });

    await expect.element(screen.getByText("Longest unbroken stretch")).toBeVisible();
    expect(screen.getByText("–").elements().length).toBeGreaterThan(0);
  });

  it("shows a pending night's deadline in the home time zone", async () => {
    const screen = await renderCard({ night: NIGHT, status: "pending", deadline: DEADLINE });

    await expect.element(screen.getByText("Pending")).toBeVisible();
    await expect
      .element(screen.getByText(/After 3:00 PM EST the card shows it as missing/v))
      .toBeVisible();
  });

  it("shows a missing night's deadline in the home time zone", async () => {
    const screen = await renderCard({ night: NIGHT, status: "missing", deadline: DEADLINE });

    await expect.element(screen.getByText("Missing")).toBeVisible();
    await expect
      .element(screen.getByText("Last night’s data didn’t arrive by 3:00 PM EST."))
      .toBeVisible();
  });

  it("shows the no-use message and zero usage for an unused night", async () => {
    const screen = await renderCard({ night: NIGHT, status: "unused" });

    await expect.element(screen.getByText("Not used")).toBeVisible();
    await expect.element(screen.getByText("The machine recorded no use last night.")).toBeVisible();
    await expect.element(screen.getByText("0h 0m")).toBeVisible();
  });
});
