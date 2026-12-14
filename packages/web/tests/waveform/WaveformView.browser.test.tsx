import { afterEach, expect, it, vi } from "vitest";
import { render, type RenderResult } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { WaveformView, type WaveformViewProps } from "../../src/waveform/WaveformView.tsx";
import "../../src/styles/base.css";
import { HttpError } from "../../src/api/errors.ts";
import { OVERVIEW, stretch, windowData } from "../support/waveform.ts";

const RANGE = stretch("03:12:00", "03:17:00");
// Matches the chart for any stretch.
const CHART = { name: "Flow, pressure, leak, and flow limitation", exact: false };

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderView(props: Partial<WaveformViewProps> = {}): Promise<RenderResult> {
  return await render(
    <HomeZoneProvider value="America/New_York">
      <WaveformView
        overview={OVERVIEW}
        range={RANGE}
        settled={props.range ?? RANGE}
        signals={{ data: windowData(RANGE), error: null, isFetching: false }}
        onRetry={() => undefined}
        onMove={() => undefined}
        {...props}
      />
    </HomeZoneProvider>,
  );
}

/** Returns the `signals` prop for a night whose recordings failed to load with HTTP status `status`. */
const failed = (status: number): WaveformViewProps["signals"] => ({
  data: undefined,
  error: new HttpError(status, `HTTP ${status.toString()}`),
  isFetching: false,
});

it("shows the night, the session, and the stretch's times in the home zone", async () => {
  const screen = await renderView();

  await expect
    .element(screen.getByRole("heading", { level: 1 }))
    .toHaveTextContent("Mon, Jan 7 → Tue, Jan 8");
  await expect.element(screen.getByText("Session 2 · 3:12:00 AM – 3:17:00 AM EST")).toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Signals" })).toBeInTheDocument();
  await expect.element(screen.getByText(/No recording/v)).not.toBeInTheDocument();
});

it("copies the address of the night and the stretch", async () => {
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await renderView();

  await screen.getByRole("button", { name: "Copy link" }).click();

  await expect.element(screen.getByText("Link copied")).toBeVisible();
  expect(write.mock.calls).toStrictEqual([
    [`${window.location.origin}/waveform/2030-01-07/2030-01-08T08:12:00Z/2030-01-08T08:17:00Z`],
  ]);
});

it("lists the part of the stretch that no recording covers", async () => {
  const screen = await renderView({ range: stretch("03:40:00", "04:10:00") });

  await expect.element(screen.getByText("No recording 3:50:00 AM – 3:58:00 AM EST")).toBeVisible();
});

it("draws the window's lanes for the stretch", async () => {
  const screen = await renderView();

  await expect
    .element(
      screen.getByRole("img", {
        name: "Flow, pressure, leak, and flow limitation, 3:12:00 AM – 3:17:00 AM EST",
      }),
    )
    .toBeVisible();
});

it("shows a busy region in place of the lanes until the night's recordings arrive", async () => {
  const screen = await renderView({
    signals: { data: undefined, error: null, isFetching: true },
  });
  const signals = screen.getByRole("region", { name: "Signals" });

  await expect.element(signals).toBeInTheDocument();
  expect(signals.element().querySelector("[aria-busy='true']")).not.toBeNull();
  await expect.element(screen.getByRole("img", CHART)).not.toBeInTheDocument();
});

it("shows a failed load's error in place of the lanes, and Retry loads the recordings again", async () => {
  const onRetry = vi.fn<() => void>();
  const screen = await renderView({ signals: failed(500), onRetry });

  await expect
    .element(screen.getByRole("heading", { name: "Couldn’t load the signals" }))
    .toBeVisible();
  await expect.element(screen.getByRole("alert").getByText("HTTP 500")).toBeVisible();
  await expect.element(screen.getByRole("img", CHART)).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Retry" }).click();

  expect(onRetry).toHaveBeenCalledOnce();
});

it("still renders the lanes when a load fails after the recordings have arrived", async () => {
  const screen = await renderView({
    signals: { data: windowData(RANGE), error: new HttpError(500, "HTTP 500"), isFetching: false },
  });

  await expect.element(screen.getByRole("img", CHART)).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("says that the next import reads a changed recording file again", async () => {
  const screen = await renderView({ signals: failed(412) });

  await expect
    .element(
      screen
        .getByRole("alert")
        .getByText(
          "A recording file changed after airway imported it. The next import reads it again.",
        ),
    )
    .toBeVisible();
});

it('shows "No recordings for this night" for a night without sessions or recordings', async () => {
  const screen = await renderView({ overview: { ...OVERVIEW, sessions: [], segments: [] } });

  await expect
    .element(screen.getByRole("heading", { name: "No recordings for this night" }))
    .toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Signals" })).not.toBeInTheDocument();
});

it("moves the stretch to the next event and to the previous event, and keeps its length", async () => {
  const onMove = vi.fn<(range: TimeRange) => void>();
  const screen = await renderView({ onMove });

  // The stretch's middle is at 03:14:30, between the apnea and the hypopnea.
  await screen.getByRole("button", { name: "Next event" }).click();
  await screen.getByRole("button", { name: "Previous event" }).click();

  expect(onMove.mock.calls).toStrictEqual([
    [stretch("03:13:00", "03:18:00")],
    [stretch("03:10:47", "03:15:47")],
  ]);
});

it("disables an event button when no event is on the button's side of the stretch", async () => {
  const screen = await renderView({ range: stretch("03:16:00", "03:21:00") });

  await expect.element(screen.getByRole("button", { name: "Next event" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Previous event" })).toBeEnabled();
});
