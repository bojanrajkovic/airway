import type { WaveformPiece } from "@airway/contract/api/waveform";
import { sampleReaders } from "@airway/edf/signals";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { downsample, sampleSpan, type Buckets, type Run } from "../../src/waveform/downsample.ts";

const START = Temporal.Instant.from("2030-01-10T03:00:00Z");
const STEP = 40;
const at = (ms: number): Temporal.Instant => START.add({ milliseconds: ms });
const offset = (instant: Temporal.Instant): number =>
  instant.epochMilliseconds - START.epochMilliseconds;
// Each record holds one sample. The physical range equals the digital range, so a sample's
// physical value equals its digital value.
const SIGNAL = {
  label: "Flow.40ms",
  unit: "",
  physicalMin: "-1000",
  physicalMax: "1500",
  digitalMin: -1000,
  digitalMax: 1500,
  samplesPerRecord: 1,
};
// A digital value outside the signal's range, which the reader returns as NaN.
const MISSING = 2000;

/** Returns a run that reads `values` from record bytes. `first` is the position of `values[0]` in the file. */
function file(values: number[], first = 0): Run {
  const bytes = new Uint8Array(2 * values.length);
  const view = new DataView(bytes.buffer);

  values.forEach((value, i) => {
    view.setInt16(2 * i, Number.isNaN(value) ? MISSING : value, true);
  });

  const { "Flow.40ms": samples } = sampleReaders(bytes, { signals: [SIGNAL] }, [
    "Flow.40ms",
  ])._unsafeUnwrap();

  return { start: START, step: STEP, first, samples };
}

// A file of up to 2,000 samples, and a window that starts up to 10 s before the file and can end
// after it.
const anyFile = fc.array(fc.integer({ min: -1000, max: 1500 }), {
  minLength: 1,
  maxLength: 2000,
});
const anyWindow = fc
  .record({
    from: fc.integer({ min: -10_000, max: 80_000 }),
    length: fc.integer({ min: 1, max: 90_000 }),
    buckets: fc.integer({ min: 1, max: 400 }),
  })
  .map(({ from, length, buckets }): Buckets => ({
    from: at(from),
    to: at(from + length),
    buckets,
  }));

type Point = { ms: number; low: number; high: number };

/** Returns each plotted point's time in milliseconds after the file's start, with its low and high value. */
function points(piece: WaveformPiece): Point[] {
  const lows = piece.kind === "range" ? piece.min : piece.values;
  const highs = piece.kind === "range" ? piece.max : piece.values;

  return lows.map((low, i) => ({
    ms: offset(piece.start) + i * piece.step,
    low,
    high: highs[i] ?? Number.NaN,
  }));
}

describe("downsample", () => {
  it("keeps every sample in the window between its bucket's lowest and highest value", () => {
    fc.assert(
      fc.property(anyFile, anyWindow, (values, window) => {
        const piece = downsample(file(values), window);
        const plotted = piece === undefined ? [] : points(piece);

        values.forEach((value, i) => {
          const ms = i * STEP;

          if (ms >= offset(window.from) && ms < offset(window.to)) {
            const point = plotted.findLast((candidate) => candidate.ms <= ms);

            expect(point?.low).toBeLessThanOrEqual(value);
            expect(point?.high).toBeGreaterThanOrEqual(value);
          }
        });
      }),
    );
  });

  it("returns raw samples when a bucket would hold two or fewer, and ranges otherwise", () => {
    fc.assert(
      fc.property(anyFile, anyWindow, (values, window) => {
        const piece = downsample(file(values), window);
        const perBucket = (offset(window.to) - offset(window.from)) / STEP / window.buckets;

        if (piece !== undefined) {
          expect(piece.kind).toBe(perBucket <= 2 ? "samples" : "range");
        }
      }),
    );
  });

  it("returns at most two buckets more than the window asked for", () => {
    fc.assert(
      fc.property(anyFile, anyWindow, (values, window) => {
        const piece = downsample(file(values), window);

        if (piece?.kind === "range") {
          expect(piece.min.length).toBeLessThanOrEqual(window.buckets + 2);
          expect(piece.max).toHaveLength(piece.min.length);
        }
      }),
    );
  });

  it("returns the same buckets for the part that two windows of one length share", () => {
    fc.assert(
      fc.property(
        anyFile,
        anyWindow,
        fc.integer({ min: 1, max: 20_000 }),
        (values, window, shift) => {
          const moved = {
            ...window,
            from: window.from.add({ milliseconds: shift }),
            to: window.to.add({ milliseconds: shift }),
          };
          const first = downsample(file(values), window);
          const second = downsample(file(values), moved);

          if (first !== undefined && second !== undefined) {
            const shared = new Map(points(first).map((point) => [point.ms, point]));

            for (const point of points(second)) {
              expect(shared.get(point.ms) ?? point).toEqual(point);
            }
          }
        },
      ),
    );
  });

  it("returns the same piece from the span's samples as from the whole file", () => {
    fc.assert(
      fc.property(anyFile, anyWindow, (values, window) => {
        const whole = file(values);
        const { from, to } = sampleSpan(window, whole);

        expect(downsample(file(values.slice(from, to), from), window)).toEqual(
          downsample(whole, window),
        );
      }),
    );
  });

  it("ignores NaN in a bucket and returns NaN for a bucket whose samples are all NaN", () => {
    const { NaN: bad } = Number;
    const piece = downsample(file([1, bad, 3, bad, bad, bad, 5, 6, 7]), {
      from: at(0),
      to: at(9 * STEP),
      buckets: 3,
    });

    expect(piece).toMatchObject({ kind: "range", min: [1, bad, 5], max: [3, bad, 7] });
  });

  it("starts a range piece on a bucket edge and spaces its points one bucket apart", () => {
    const values = Array.from({ length: 100 }, (_, i) => i);
    // 60 samples in 6 buckets is 10 per bucket, and sample 25 is inside the bucket that starts at 20.
    const piece = downsample(file(values), { from: at(25 * STEP), to: at(85 * STEP), buckets: 6 });

    expect(piece).toMatchObject({ kind: "range", step: 10 * STEP });
    expect(piece?.start).toEqual(at(20 * STEP));
    expect(piece?.kind === "range" && piece.min).toEqual([20, 30, 40, 50, 60, 70, 80]);
  });

  it("ends the first bucket on a bucket edge when the samples start inside a bucket", () => {
    // The samples start at position 25, inside the bucket of positions 20 to 29.
    const values = Array.from({ length: 75 }, (_, i) => i + 25);
    const piece = downsample(file(values, 25), {
      from: at(25 * STEP),
      to: at(85 * STEP),
      buckets: 6,
    });

    expect(piece?.start).toEqual(at(20 * STEP));
    expect(piece).toMatchObject({
      kind: "range",
      min: [25, 30, 40, 50, 60, 70, 80],
      max: [29, 39, 49, 59, 69, 79, 89],
    });
  });

  it("returns undefined when the window ends before the file or starts after it", () => {
    expect(
      downsample(file([1, 2, 3]), { from: at(-500), to: at(-100), buckets: 4 }),
    ).toBeUndefined();
    expect(
      downsample(file([1, 2, 3]), { from: at(1000), to: at(2000), buckets: 4 }),
    ).toBeUndefined();
  });
});
