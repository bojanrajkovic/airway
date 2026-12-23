import { describe, expect, it } from "vitest";
import type { WaveformPiece } from "../../src/waveform/model.ts";
import { toLanePoints } from "../../src/waveform/points.ts";

const START = Temporal.Instant.from("2030-01-08T08:12:00Z");
const X = START.epochMilliseconds;

describe("toLanePoints", () => {
  it("returns one point per sample, `step` milliseconds apart", () => {
    const piece: WaveformPiece = { kind: "samples", start: START, step: 40, values: [1, 2, 3] };

    expect(toLanePoints([piece])).toStrictEqual([
      [X, 1],
      [X + 40, 2],
      [X + 80, 3],
    ]);
  });

  it("returns each bucket's lowest value and then its highest, both at the bucket's start", () => {
    const piece: WaveformPiece = {
      kind: "range",
      start: START,
      step: 1000,
      min: [-10, -8],
      max: [14, 12],
    };

    expect(toLanePoints([piece])).toStrictEqual([
      [X, -10],
      [X, 14],
      [X + 1000, -8],
      [X + 1000, 12],
    ]);
  });

  it("puts a null point before each later piece, so the line breaks between two pieces", () => {
    const later = START.add({ minutes: 8 });
    const pieces: WaveformPiece[] = [
      { kind: "samples", start: START, step: 2000, values: [5] },
      { kind: "samples", start: later, step: 2000, values: [6] },
    ];

    expect(toLanePoints(pieces)).toStrictEqual([
      [X, 5],
      [later.epochMilliseconds, null],
      [later.epochMilliseconds, 6],
    ]);
  });

  it("returns an empty list for a signal without pieces", () => {
    expect(toLanePoints([])).toStrictEqual([]);
  });
});
