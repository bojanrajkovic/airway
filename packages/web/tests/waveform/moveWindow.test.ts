import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { TimeRange } from "../../src/waveform/extent.ts";
import {
  instantAt,
  panWindow,
  settleWindow,
  shiftInside,
  moveWindowByWheel,
  zoomWindow,
} from "../../src/waveform/moveWindow.ts";

// Times are on the morning of 2030-01-08, in UTC.
const at = (time: string): Temporal.Instant => Temporal.Instant.from(`2030-01-08T${time}Z`);
const range = (from: string, to: string): TimeRange => ({ from: at(from), to: at(to) });
const EXTENT = range("03:00:00", "09:00:00");

describe("shiftInside", () => {
  it("returns a window unchanged when it's inside the extent", () => {
    expect(shiftInside(range("03:12:00", "03:17:00"), EXTENT)).toEqual(
      range("03:12:00", "03:17:00"),
    );
  });

  it("moves a window that starts before the extent to the extent's start and keeps its length", () => {
    expect(shiftInside(range("02:50:00", "03:20:00"), EXTENT)).toEqual(
      range("03:00:00", "03:30:00"),
    );
  });

  it("moves a window that ends after the extent to the extent's end and keeps its length", () => {
    expect(shiftInside(range("08:45:00", "09:15:00"), EXTENT)).toEqual(
      range("08:30:00", "09:00:00"),
    );
  });

  it("returns the extent for a window that is longer than the extent", () => {
    expect(shiftInside(range("02:00:00", "10:00:00"), EXTENT)).toEqual(EXTENT);
  });
});

describe("panWindow", () => {
  it("moves the window later by the given time", () => {
    expect(panWindow(range("03:12:00", "03:17:00"), 90_000, EXTENT)).toEqual(
      range("03:13:30", "03:18:30"),
    );
  });

  it("stops at the extent's start", () => {
    expect(panWindow(range("03:02:00", "03:07:00"), -600_000, EXTENT)).toEqual(
      range("03:00:00", "03:05:00"),
    );
  });
});

describe("zoomWindow", () => {
  it("halves the window around its middle", () => {
    expect(zoomWindow(range("03:10:00", "03:20:00"), at("03:15:00"), 0.5, EXTENT)).toEqual(
      range("03:12:30", "03:17:30"),
    );
  });

  it("keeps the anchor at the same share of the window", () => {
    // The anchor is a quarter of the way through the window before and after.
    expect(zoomWindow(range("03:10:00", "03:20:00"), at("03:12:30"), 2, EXTENT)).toEqual(
      range("03:07:30", "03:27:30"),
    );
  });

  it("stops zooming in at 10 seconds", () => {
    expect(zoomWindow(range("03:12:00", "03:12:12"), at("03:12:06"), 0.5, EXTENT)).toEqual(
      range("03:12:01", "03:12:11"),
    );
  });

  it("leaves a window shorter than 10 seconds unchanged when zooming in", () => {
    expect(zoomWindow(range("03:12:00", "03:12:05"), at("03:12:02"), 0.5, EXTENT)).toEqual(
      range("03:12:00", "03:12:05"),
    );
  });

  it("stops zooming out at the extent", () => {
    expect(zoomWindow(range("04:00:00", "08:00:00"), at("06:00:00"), 2, EXTENT)).toEqual(EXTENT);
  });

  it("moves a zoomed window back inside when it crosses the extent's start", () => {
    expect(zoomWindow(range("03:02:00", "03:07:00"), at("03:04:30"), 4, EXTENT)).toEqual(
      range("03:00:00", "03:20:00"),
    );
  });

  it("returns a window that is inside the extent and at least 10 seconds long", async () => {
    const [start, end] = [EXTENT.from.epochMilliseconds, EXTENT.to.epochMilliseconds];

    await fc.assert(
      fc.property(
        fc.integer({ min: start, max: end - 10_000 }),
        fc.integer({ min: 10_000, max: end - start }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0.05, max: 20, noNaN: true }),
        (from, length, share, factor) => {
          const to = Math.min(from + length, end);
          const window = {
            from: Temporal.Instant.fromEpochMilliseconds(from),
            to: Temporal.Instant.fromEpochMilliseconds(to),
          };
          const anchor = Temporal.Instant.fromEpochMilliseconds(
            Math.round(from + share * (to - from)),
          );
          const zoomed = zoomWindow(window, anchor, factor, EXTENT);

          expect(zoomed.from.epochMilliseconds).toBeGreaterThanOrEqual(start);
          expect(zoomed.to.epochMilliseconds).toBeLessThanOrEqual(end);
          expect(
            zoomed.to.epochMilliseconds - zoomed.from.epochMilliseconds,
          ).toBeGreaterThanOrEqual(10_000);
        },
      ),
    );
  });
});

describe("instantAt", () => {
  it("returns the instant at a share of the window's length", () => {
    expect(instantAt(range("03:10:00", "03:20:00"), 0.25)).toEqual(at("03:12:30"));
  });
});

describe("moveWindowByWheel", () => {
  const WINDOW = range("03:10:00", "03:20:00");
  const WIDTH = 1200;
  const still = { dx: 0, dy: 0, shiftKey: false, ctrlKey: false, share: 0.25 };
  const lengthOf = ({ from, to }: TimeRange): number =>
    to.epochMilliseconds - from.epochMilliseconds;
  // A zoom rounds the window's start and end to whole milliseconds, so the tests compare the time
  // under the pointer to within a few milliseconds.
  const msAt = (window: TimeRange, share: number): number =>
    instantAt(window, share).epochMilliseconds;

  it("zooms out around the pointer when the wheel turns down", () => {
    const zoomed = moveWindowByWheel(WINDOW, { ...still, dy: 100 }, WIDTH, EXTENT);

    // A notch of 100 pixels multiplies the length by e^0.2.
    expect(lengthOf(zoomed) / 600_000).toBeCloseTo(Math.exp(0.2), 5);
    expect(msAt(zoomed, 0.25)).toBeCloseTo(at("03:12:30").epochMilliseconds, -1);
  });

  it("zooms in around the pointer when the wheel turns up", () => {
    const zoomed = moveWindowByWheel(WINDOW, { ...still, dy: -100 }, WIDTH, EXTENT);

    expect(lengthOf(zoomed) / 600_000).toBeCloseTo(Math.exp(-0.2), 5);
    expect(msAt(zoomed, 0.25)).toBeCloseTo(at("03:12:30").epochMilliseconds, -1);
  });

  it("zooms five times as fast for a trackpad pinch, which the browser reports as a wheel event with Ctrl", () => {
    const zoomed = moveWindowByWheel(WINDOW, { ...still, dy: -20, ctrlKey: true }, WIDTH, EXTENT);

    expect(lengthOf(zoomed) / 600_000).toBeCloseTo(Math.exp(-0.2), 5);
  });

  it("pans by the scrolled share of the width for a horizontal scroll", () => {
    expect(moveWindowByWheel(WINDOW, { ...still, dx: 120 }, WIDTH, EXTENT)).toEqual(
      range("03:11:00", "03:21:00"),
    );
  });

  it("pans for a vertical scroll with Shift", () => {
    expect(
      moveWindowByWheel(WINDOW, { ...still, dy: -120, shiftKey: true }, WIDTH, EXTENT),
    ).toEqual(range("03:09:00", "03:19:00"));
  });

  it("pans without a zoom when a scroll is more horizontal than vertical", () => {
    expect(moveWindowByWheel(WINDOW, { ...still, dx: 120, dy: 60 }, WIDTH, EXTENT)).toEqual(
      range("03:11:00", "03:21:00"),
    );
  });

  it("zooms without a pan when a scroll is more vertical than horizontal", () => {
    const zoomed = moveWindowByWheel(WINDOW, { ...still, dx: 60, dy: -100 }, WIDTH, EXTENT);

    expect(lengthOf(zoomed) / 600_000).toBeCloseTo(Math.exp(-0.2), 5);
    expect(msAt(zoomed, 0.25)).toBeCloseTo(at("03:12:30").epochMilliseconds, -1);
  });
});

describe("settleWindow", () => {
  it("returns a window in whole seconds unchanged", () => {
    expect(settleWindow(range("03:12:00", "03:17:00"), EXTENT)).toEqual(
      range("03:12:00", "03:17:00"),
    );
  });

  it("rounds the start to the nearest second and keeps the length", () => {
    expect(settleWindow(range("03:12:00.4", "03:17:00.4"), EXTENT)).toEqual(
      range("03:12:00", "03:17:00"),
    );
    expect(settleWindow(range("03:12:00.6", "03:17:00.6"), EXTENT)).toEqual(
      range("03:12:01", "03:17:01"),
    );
  });

  it("rounds the length to the nearest second", () => {
    expect(settleWindow(range("03:12:00", "03:12:10.4"), EXTENT)).toEqual(
      range("03:12:00", "03:12:10"),
    );
  });

  it("returns a window of one second for a shorter window", () => {
    expect(settleWindow(range("03:12:00", "03:12:00.2"), EXTENT)).toEqual(
      range("03:12:00", "03:12:01"),
    );
  });

  it("moves a rounded window back inside when it crosses the extent's end", () => {
    expect(settleWindow(range("08:59:50.6", "09:00:00"), EXTENT)).toEqual(
      range("08:59:51", "09:00:00"),
    );
  });
});
