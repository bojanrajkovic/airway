import { AhiOutcome, EventSource, EventType, SessionSource } from "@airway/contract/derived/values";
import { describe, expect, it } from "vitest";
import {
  adjustNight,
  findDisconnections,
  type Disconnection,
  type SampleColumns,
  type ScoredEvent,
} from "../src/disconnections.ts";
import type { Session } from "../src/sessions.ts";

const at = (seconds: number): Temporal.Instant =>
  Temporal.Instant.from("2030-01-08T02:00:00Z").add({ seconds });

// Each state is a sample's leak in L/s and mask pressure in cmH2O.
const STATES = {
  on: [0.1, 8],
  off: [2, 0.2],
  leakOnly: [2, 8],
  lowPressureOnly: [0.1, 0.2],
  missing: [Number.NaN, Number.NaN],
} as const;

type Run = readonly [seconds: number, state: keyof typeof STATES];

// Builds one PLD file's samples from runs of seconds in each state.
function file(start: number, runs: readonly Run[], session = 1): SampleColumns {
  const states = runs.flatMap(([seconds, state]) =>
    Array.from({ length: seconds / 2 }, () => STATES[state]),
  );

  return {
    session,
    ts: Float64Array.from(states, (_, i) => at(start + 2 * i).epochMilliseconds),
    signals: {
      leak: Float64Array.from(states, ([leak]) => leak),
      mask_pressure: Float64Array.from(states, ([, pressure]) => pressure),
    },
  };
}

const disconnection = (start: number, end: number, session = 1): Disconnection => ({
  session,
  start: at(start),
  end: at(end),
});

describe("findDisconnections", () => {
  it("finds a run of 6 s and ignores a run of 4 s", () => {
    const samples = [
      file(0, [
        [10, "on"],
        [4, "off"],
        [10, "on"],
        [6, "off"],
        [10, "on"],
      ]),
    ];

    expect(findDisconnections(samples)).toEqual([disconnection(24, 30)]);
  });

  it.each(["leakOnly", "lowPressureOnly", "missing"] as const)(
    "ignores a run of %s samples",
    (state) => {
      expect(
        findDisconnections([
          file(0, [
            [10, "on"],
            [60, state],
            [10, "on"],
          ]),
        ]),
      ).toEqual([]);
    },
  );

  it("includes the gap between two files in a session when the hose is off on both sides", () => {
    const samples = [
      file(0, [
        [80, "on"],
        [20, "off"],
      ]),
      file(130, [
        [10, "off"],
        [50, "on"],
      ]),
    ];

    expect(findDisconnections(samples)).toEqual([disconnection(80, 140)]);
  });

  it("joins consecutive files whose samples are all disconnected", () => {
    const samples = [file(0, [[60, "off"]]), file(90, [[60, "off"]]), file(180, [[60, "off"]])];

    expect(findDisconnections(samples)).toEqual([disconnection(0, 240)]);
  });

  it("counts only the recorded time on both sides of a gap toward the 6 s minimum", () => {
    const around = (before: number, after: number): SampleColumns[] => [
      file(0, [
        [60, "on"],
        [before, "off"],
      ]),
      file(100, [
        [after, "off"],
        [60, "on"],
      ]),
    ];

    expect(findDisconnections(around(2, 2))).toEqual([]);
    expect(findDisconnections(around(4, 2))).toEqual([disconnection(60, 102)]);
  });

  it("returns two disconnections when the hose is off on only one side of a gap", () => {
    const samples = [
      file(0, [
        [40, "on"],
        [20, "off"],
      ]),
      file(90, [
        [2, "on"],
        [20, "off"],
      ]),
    ];

    expect(findDisconnections(samples)).toEqual([disconnection(40, 60), disconnection(92, 112)]);
  });

  it("returns separate disconnections for two sessions", () => {
    const samples = [file(0, [[60, "off"]], 1), file(90, [[60, "off"]], 2)];

    expect(findDisconnections(samples)).toEqual([
      disconnection(0, 60, 1),
      disconnection(90, 150, 2),
    ]);
  });

  it("joins disconnections across a gap of 5 minutes and separates them at a longer gap", () => {
    const gap = (seconds: number): SampleColumns[] => [
      file(0, [[60, "off"]]),
      file(60 + seconds, [[60, "off"]]),
    ];

    expect(findDisconnections(gap(300))).toHaveLength(1);
    expect(findDisconnections(gap(302))).toHaveLength(2);
  });

  it("returns nothing for a night without samples", () => {
    expect(findDisconnections([])).toEqual([]);
    expect(findDisconnections([file(0, [])])).toEqual([]);
  });
});

const apnea = (
  start: number,
  duration: number | null,
  overrides: Partial<ScoredEvent> = {},
): ScoredEvent => ({
  ts: at(start),
  duration,
  type: EventType.UnclassifiedApnea,
  source: EventSource.Resmed,
  ...overrides,
});

const session = (number: number, start: number, end: number): Session => ({
  session: number,
  start: at(start),
  end: at(end),
  source: SessionSource.Str,
});

// Finds the disconnections in `samples` and adjusts a night with one session of `usage` minutes.
function adjust(
  samples: readonly SampleColumns[],
  events: readonly ScoredEvent[],
  { usage = 60, outcome = AhiOutcome.Match, sessions = [session(1, 0, usage * 60)] } = {},
) {
  return adjustNight({
    usage,
    ahiCheck: outcome,
    events,
    sessions,
    samples,
    disconnections: findDisconnections(samples),
  });
}

const hour = (...runs: Run[]): SampleColumns =>
  file(0, [...runs, [3600 - runs.reduce((sum, [seconds]) => sum + seconds, 0), "on"]]);

describe("adjustNight", () => {
  it("returns the machine's AHI and usage on a night without disconnections", () => {
    expect(adjust([hour()], [apnea(100, 20), apnea(200, 120), apnea(400, null)])).toEqual({
      adjusted: { adjusted_ahi: 3, adjusted_usage: 60 },
      excludedBy: [null, null, null],
      adjustments: [],
    });
  });

  it("subtracts both the excluded apneas and the disconnected time", () => {
    const samples = [hour([600, "on"], [600, "off"])];
    const events = [apnea(700, 20), apnea(2000, 20), apnea(2100, 20)];

    // 2 events in 50 minutes is an AHI of 2.4.
    expect(adjust(samples, events)).toEqual({
      adjusted: { adjusted_ahi: 2.4, adjusted_usage: 50 },
      excludedBy: ["hose_disconnected", null, null],
      adjustments: [{ adjustment: "hose_disconnected", events: 1, minutes: 10 }],
    });
  });

  it("rounds down to tenths", () => {
    // 1 event in 59 minutes is 1.0169 events per hour.
    expect(adjust([hour([60, "off"])], [apnea(1000, 20)]).adjusted).toEqual({
      adjusted_ahi: 1,
      adjusted_usage: 59,
    });
  });

  it("counts an apnea when the disconnection covers just under half of it, and excludes the apnea at half", () => {
    const samples = [hour([100, "on"], [20, "off"])];

    expect(adjust(samples, [apnea(100, 42)]).excludedBy).toEqual([null]);
    expect(adjust(samples, [apnea(100, 40)]).excludedBy).toEqual(["hose_disconnected"]);
  });

  it("excludes an apnea when two disconnections together cover half of it", () => {
    const samples = [hour([100, "on"], [10, "off"], [20, "on"], [10, "off"])];

    expect(adjust(samples, [apnea(100, 40)]).excludedBy).toEqual(["hose_disconnected"]);
  });

  it("counts an apnea during high leak with normal pressure, or low pressure with normal leak", () => {
    const samples = [hour([100, "on"], [60, "leakOnly"], [60, "lowPressureOnly"])];

    expect(adjust(samples, [apnea(110, 30), apnea(170, 30)]).excludedBy).toEqual([null, null]);
  });

  it("compares the disconnected time with only the recorded part of an apnea that extends into a gap between files", () => {
    // Both apneas have 10 s of samples and 20 s in the gap, and the hose is on after the gap.
    const cover = (off: number): SampleColumns[] => [
      file(0, [
        [100 - off, "on"],
        [off, "off"],
      ]),
      file(130, [[60, "on"]]),
    ];

    expect(adjust(cover(6), [apnea(90, 30)]).excludedBy).toEqual(["hose_disconnected"]);
    expect(adjust(cover(0), [apnea(90, 30)]).excludedBy).toEqual([null]);
  });

  it("counts a joined gap as disconnected time in both an apnea and the usage", () => {
    const samples = [
      file(0, [
        [1790, "on"],
        [10, "off"],
      ]),
      file(1840, [
        [10, "off"],
        [1750, "on"],
      ]),
    ];
    const adjusted = adjust(samples, [apnea(1780, 60)]);

    // The hose is off from 1790 s to 1850 s, which is 50 s of the 60 s apnea.
    expect(adjusted.excludedBy).toEqual(["hose_disconnected"]);
    expect(adjusted.adjustments).toEqual([
      { adjustment: "hose_disconnected", events: 1, minutes: 1 },
    ]);
  });

  it("counts an apnea that has no samples and no disconnection", () => {
    expect(adjust([], [apnea(100, 20)]).excludedBy).toEqual([null]);
  });

  it("doesn't exclude a hypopnea, an arousal, or an airway candidate during a disconnection", () => {
    const events = [
      apnea(110, null, { type: EventType.Hypopnea }),
      apnea(112, null, { type: EventType.Arousal }),
      apnea(114, 20, { source: EventSource.AirwayCandidate }),
    ];
    const { adjusted, excludedBy } = adjust([hour([100, "on"], [600, "off"])], events);

    expect(excludedBy).toEqual([null, null, null]);
    // Only the hypopnea counts toward the AHI: 1 event in 50 minutes.
    expect(adjusted.adjusted_ahi).toBe(1.2);
  });

  it("subtracts only the disconnected time inside the session", () => {
    const samples = [file(3540, [[120, "off"]])];

    expect(adjust(samples, []).adjusted).toEqual({ adjusted_ahi: 0, adjusted_usage: 59 });
  });

  it("returns null columns when less than a minute of usage is left, and still lists the adjustment", () => {
    // The PLD file starts 30 s after the session, so 30 s of usage is left.
    expect(adjust([file(30, [[3570, "off"]])], [apnea(100, 20)])).toEqual({
      adjusted: { adjusted_ahi: null, adjusted_usage: null },
      excludedBy: ["hose_disconnected"],
      adjustments: [{ adjustment: "hose_disconnected", events: 1, minutes: 59.5 }],
    });
  });

  it.each([AhiOutcome.Mismatch, AhiOutcome.NoUsage])(
    "returns null columns and excludes no events on a night whose AHI check is %s",
    (outcome) => {
      const samples = [hour([100, "on"], [600, "off"])];

      expect(adjust(samples, [apnea(110, 20)], { outcome })).toEqual({
        adjusted: { adjusted_ahi: null, adjusted_usage: null },
        excludedBy: [null],
        adjustments: [],
      });
    },
  );
});
