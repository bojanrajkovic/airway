import { expect, it, vi } from "vitest";
import { render, type RenderResult } from "vitest-browser-react";
import { userEvent } from "vitest/browser";
import { HomeZoneProvider } from "../../src/lib/homeZone.tsx";
import type { TimeRange } from "../../src/waveform/extent.ts";
import { OverviewStrip } from "../../src/waveform/OverviewStrip.tsx";
import "../../src/styles/base.css";
import { at, OVERVIEW, stretch } from "../support/waveform.ts";

// The night in `OVERVIEW` runs from 00:40 to 06:50, so its middle is 03:45.
const EXTENT = stretch("00:40:00", "06:50:00");
const RANGE = stretch("03:12:00", "03:17:00");
const onMove = vi.fn<(range: TimeRange) => void>();

async function renderStrip(): Promise<RenderResult> {
  onMove.mockClear();

  return await render(
    <HomeZoneProvider value="America/New_York">
      <OverviewStrip extent={EXTENT} onMove={onMove} overview={OVERVIEW} range={RANGE} />
    </HomeZoneProvider>,
  );
}

const lengthOf = ({ from, to }: TimeRange): number => to.epochMilliseconds - from.epochMilliseconds;
const middleOf = ({ from, to }: TimeRange): number =>
  (from.epochMilliseconds + to.epochMilliseconds) / 2;

it("shows the number of sessions and the window's times", async () => {
  const screen = await renderStrip();

  await expect.element(screen.getByText("Whole night · 2 sessions")).toBeVisible();
  await expect.element(screen.getByText("Window 3:12 AM – 3:17 AM")).toBeVisible();
});

it("centers the window on a clicked time and keeps its length", async () => {
  const screen = await renderStrip();
  const track = screen.getByRole("group", { name: "Window position" });
  const { width, height } = track.element().getBoundingClientRect();

  await track.click({ position: { x: width / 2, y: height / 2 } });

  const moved = onMove.mock.lastCall?.[0] ?? RANGE;

  expect(lengthOf(moved)).toBe(300_000);
  // The click is within a pixel of the strip's middle, and a pixel is under a minute.
  expect(Math.abs(middleOf(moved) - at("03:45:00").epochMilliseconds)).toBeLessThan(60_000);
});

it("moves the window later with the right arrow key and keeps its length", async () => {
  const screen = await renderStrip();

  screen.getByRole("slider").element().focus();
  await userEvent.keyboard("{ArrowRight}");

  const moved = onMove.mock.lastCall?.[0] ?? RANGE;
  const shift = middleOf(moved) - middleOf(RANGE);

  expect(onMove).toHaveBeenCalledOnce();
  expect(lengthOf(moved)).toBe(300_000);
  // The step is a thousandth of the night, or 22 s. The slider rounds the window's middle to a
  // whole number of steps, so the first press moves the middle by between half a step and a step
  // and a half.
  expect(shift).toBeGreaterThan(11_000);
  expect(shift).toBeLessThan(34_000);
});
