import { afterEach, expect, it, vi } from "vitest";
import { render, type RenderResult } from "vitest-browser-react";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import { WaveformView, type WaveformViewProps } from "../../src/waveform/WaveformView.tsx";
import "../../src/styles/base.css";
import { OVERVIEW, stretch } from "../support/waveform.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderView(props: Partial<WaveformViewProps> = {}): Promise<RenderResult> {
  return await render(
    <HomeZoneProvider value="America/New_York">
      <WaveformView overview={OVERVIEW} range={stretch("03:12:00", "03:17:00")} {...props} />
    </HomeZoneProvider>,
  );
}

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

it('shows "No recordings for this night" for a night without sessions or recordings', async () => {
  const screen = await renderView({ overview: { ...OVERVIEW, sessions: [], segments: [] } });

  await expect
    .element(screen.getByRole("heading", { name: "No recordings for this night" }))
    .toBeVisible();
  await expect.element(screen.getByRole("region", { name: "Signals" })).not.toBeInTheDocument();
});
