import { describe, expect, it } from "vitest";
import { formatLaneLabel, getLaneRange, LANES, type Lane } from "../../src/waveform/lanes.ts";
import { WaveformSignal, type WaveformPiece } from "../../src/waveform/model.ts";

const START = Temporal.Instant.from("2030-01-08T08:12:00Z");
const samples = (...values: number[]): WaveformPiece => ({
  kind: "samples",
  start: START,
  step: 2000,
  values,
});

function lane(signal: WaveformSignal): Lane {
  const found = LANES.find((candidate) => candidate.signal === signal);

  if (found === undefined) {
    throw new TypeError(`no lane for ${signal}`);
  }

  return found;
}

describe("getLaneRange", () => {
  it("returns the lane's fixed range when every value is inside it", () => {
    expect(getLaneRange(lane(WaveformSignal.Flow), [samples(-35, 42)])).toStrictEqual({
      min: -60,
      max: 60,
    });
    expect(getLaneRange(lane(WaveformSignal.Pressure), [samples(9.8, 10.2)])).toStrictEqual({
      min: 4,
      max: 20,
    });
    expect(getLaneRange(lane(WaveformSignal.Leak), [samples(3, 9)])).toStrictEqual({
      min: 0,
      max: 40,
    });
    expect(getLaneRange(lane(WaveformSignal.FlowLimitation), [samples(0, 0.8)])).toStrictEqual({
      min: 0,
      max: 1,
    });
  });

  it("returns the fixed range for a signal without pieces", () => {
    expect(getLaneRange(lane(WaveformSignal.Leak), [])).toStrictEqual({ min: 0, max: 40 });
  });

  it("widens one side in whole steps to include a value outside the fixed range", () => {
    expect(getLaneRange(lane(WaveformSignal.Leak), [samples(5, 47)])).toStrictEqual({
      min: 0,
      max: 60,
    });
    expect(getLaneRange(lane(WaveformSignal.Pressure), [samples(3.5, 21)])).toStrictEqual({
      min: 0,
      max: 24,
    });
  });

  it("widens both sides of the flow lane by the same amount, so zero stays in the middle", () => {
    expect(getLaneRange(lane(WaveformSignal.Flow), [samples(-20, 75)])).toStrictEqual({
      min: -80,
      max: 80,
    });
  });

  it("reads the lowest and highest values of a piece with a range per bucket", () => {
    const piece: WaveformPiece = {
      kind: "range",
      start: START,
      step: 1000,
      min: [2, -3],
      max: [50, 12],
    };

    expect(getLaneRange(lane(WaveformSignal.Leak), [piece])).toStrictEqual({ min: -20, max: 60 });
  });
});

describe("formatLaneLabel", () => {
  it("joins the lane's name, the signal's unit, and how often the machine records it", () => {
    expect(formatLaneLabel(lane(WaveformSignal.Flow), "L/min")).toBe("Flow · L/min · 25 Hz");
  });

  it("joins only the name and the rate when the unit is empty", () => {
    expect(formatLaneLabel(lane(WaveformSignal.FlowLimitation), "")).toBe(
      "Flow limitation · every 2 s",
    );
  });
});
