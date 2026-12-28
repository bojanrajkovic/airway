import type { MetricValues, NightAdjustment, NightSummary } from "@airway/contract/api/summary";
import { Adjustment } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { NightCards } from "../../src/trends/NightCards.tsx";

// A synthetic night, and 15:00 in New York on the day after it. The browser runs in Asia/Tokyo,
// where that's 05:00.
const NIGHT = Temporal.PlainDate.from("2030-01-01");
const DEADLINE = Temporal.Instant.from("2030-01-02T20:00:00Z");
const VALUES = {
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
};
const BASE = {
  night: NIGHT,
  lastNight: NIGHT,
  previous: {
    nights: 30,
    values: { usage: 467, ahi: 2.9, leak_p95: 12.6, mask_pressure_p95: 9.6 },
  },
};
const HOSE: NightAdjustment = {
  adjustment: Adjustment.HoseDisconnected,
  minutes: 0.5,
  events: [],
};

const recorded = (values: MetricValues, adjustments: NightAdjustment[] = []): NightSummary => ({
  ...BASE,
  status: "recorded",
  values,
  adjustments,
});

const renderCards = async (summary: NightSummary): ReturnType<typeof render> =>
  await render(
    <HomeZoneProvider value="America/New_York">
      <NightCards summary={summary} />
    </HomeZoneProvider>,
  );

describe("NightCards", () => {
  it("shows a recorded night's figures and how far each is from the previous nights", async () => {
    const screen = await renderCards(recorded(VALUES));

    await expect.element(screen.getByText("Tue, Jan 1 → Wed, Jan 2")).toBeVisible();

    for (const text of [
      "2.4",
      "−0.5",
      "Obstructive 1.5 · Central 0.6 · Hypopnea 0.3",
      "7h 12m",
      "−35m",
      "2 sessions · longest 4h 31m",
      "14.2 L/min",
      "+1.6",
      "30-night median 12.6 L/min",
      "10.80 cmH₂O",
      "+1.20",
      "Median 9.40 cmH₂O",
      "Compared with the previous 30 nights: average AHI and usage, median leak and pressure.",
    ]) {
      await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
    }
  });

  it.each([
    [
      12,
      "Compared with the 12 nights with data in the previous 30: average AHI and usage, median leak and pressure.",
      "12-night median 12.6 L/min",
    ],
    [
      1,
      "Compared with the 1 night with data in the previous 30: average AHI and usage, median leak and pressure.",
      "1-night median 12.6 L/min",
    ],
  ])(
    "says how many nights it compares with when %i of the previous 30 have data",
    async (nights, caption, median) => {
      const screen = await renderCards({
        ...recorded(VALUES),
        previous: { ...BASE.previous, nights },
      });

      await expect.element(screen.getByText(caption)).toBeVisible();
      await expect.element(screen.getByText(median)).toBeVisible();
    },
  );

  it("shows no differences when the previous nights have no data", async () => {
    const screen = await renderCards({
      ...recorded(VALUES),
      previous: { nights: 0, values: {} },
    });

    await expect
      .element(screen.getByText("The previous 30 nights have no data to compare with."))
      .toBeVisible();
    await expect.element(screen.getByText(/^[−+]/v)).not.toBeInTheDocument();
  });

  it("shows both AHIs on a night with an adjustment, and compares the machine's AHI with the previous nights", async () => {
    const screen = await renderCards(recorded({ ...VALUES, ahi: 6, adjusted_ahi: 6.1 }, [HOSE]));

    await expect.element(screen.getByText("6.0 / 6.1")).toBeVisible();
    await expect.element(screen.getByText("+3.1")).toBeVisible();
    await screen.getByRole("button", { name: "How the AHI was adjusted" }).click();

    await expect.element(screen.getByText("Hose disconnected")).toBeVisible();
    await expect.element(screen.getByText("−30 s")).toBeVisible();
    await expect.element(screen.getByText("Adjusted AHI")).toBeVisible();
  });

  it("explains a missing adjusted AHI", async () => {
    const screen = await renderCards(recorded({ usage: 5, ahi: 6, adjusted_ahi: null }, [HOSE]));

    await expect.element(screen.getByText("6.0 / –")).toBeVisible();
    await screen.getByRole("button", { name: "How the AHI was adjusted" }).click();

    await expect.element(screen.getByText("Too little usage left for an AHI")).toBeVisible();
  });

  it("shows only the machine's AHI on a night without adjustments", async () => {
    const screen = await renderCards(recorded({ ...VALUES, adjusted_ahi: 2.4 }));

    await expect.element(screen.getByText("AHI", { exact: true })).toBeVisible();
    await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
  });

  it("lists the unclassified apnea index only when it is above 0", async () => {
    const screen = await renderCards(recorded({ ...VALUES, ahi: 2.7, uai: 0.3 }));
    await expect.element(screen.getByText(/Unclassified\s0\.3$/v)).toBeVisible();

    const without = await renderCards(recorded({ ...VALUES, uai: 0 }));
    await expect.element(without.getByText(/Hypopnea\s0\.3$/v)).toBeVisible();
  });

  it("shows an en dash for a missing figure and hides its difference", async () => {
    const screen = await renderCards(recorded({ usage: 432, ahi: 2.4 }));

    await expect.element(screen.getByText("– sessions · longest –")).toBeVisible();
    await expect.element(screen.getByText("−35m")).toBeVisible();
    await expect.element(screen.getByText("+1.6")).not.toBeInTheDocument();
  });

  it.each([
    [{ status: "pending" }, "Last night’s data hasn’t arrived yet."],
    [{ status: "missing", deadline: DEADLINE }, "Last night’s data didn’t arrive by 3:00 PM EST."],
    [{ status: "unused" }, "The machine recorded no use on this night."],
    [{ status: "none" }, "airway has no data for this night."],
  ] as const)("shows one message in place of the cards for %o", async (status, message) => {
    const screen = await renderCards({ ...BASE, ...status });

    await expect.element(screen.getByText(message)).toBeVisible();
    await expect.element(screen.getByText("Usage")).not.toBeInTheDocument();
  });
});
