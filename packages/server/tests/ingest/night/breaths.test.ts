import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BreathRow } from "@airway/contract/derived/rows";
import { FLOW } from "@airway/edf/airsense";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { BREATH_THRESHOLD, detectBreaths, FlowFilter } from "../../../src/ingest/night/breaths.ts";
import {
  breathReader,
  folderCore,
  synthesizedNights,
  writeFolder,
} from "../../support/cpap-folder.ts";
import { toBreathRows } from "../../support/rows.ts";

const HZ = 25;

// Returns `seconds` of flow at 25 Hz, where `at(t)` gives the flow t seconds in.
const flowOf = (seconds: number, at: (t: number) => number): Float64Array =>
  Float64Array.from({ length: seconds * HZ }, (_, i) => at(i / HZ));

// A sine with a 3 s period: breathing in for 1.5 s, then out for 1.5 s. The 0.02 s shift keeps
// each zero crossing between two samples, so float error can't move an onset.
const sine = (t: number): number => 0.3 * Math.sin((2 * Math.PI * (t + 0.02)) / 3);

// Returns `flow` as both the smoothed and the raw argument to `detectBreaths`.
const twice = (flow: Float64Array): [Float64Array, Float64Array] => [flow, flow];

describe("detectBreaths", () => {
  it("finds one breath per period, leaving out the first and the last", () => {
    // 20 periods: the first in-breath has no out-breath before it, and the last breath has no end.
    const breaths = detectBreaths(...twice(flowOf(60, sine)));

    expect(breaths.start).toHaveLength(18);
    expect([...breaths.duration]).toEqual(Array.from({ length: 18 }, () => 75));
    expect(breaths.start[0]).toBe(75);
  });

  it("measures a sine breath's peak to trough and its in-breath volume", () => {
    const breaths = detectBreaths(...twice(flowOf(12, sine)));

    expect(breaths.amplitude[0]).toBeCloseTo(0.6, 3);
    // The area under a half sine of height 0.3 over 1.5 s is 2 × 0.3 × 1.5 / π.
    expect(breaths.inspiratoryVolume[0]).toBeCloseTo((2 * 0.3 * 1.5) / Math.PI, 2);
  });

  it("integrates the raw flow for volume and finds onsets in the smoothed flow", () => {
    const breaths = detectBreaths(
      flowOf(12, sine),
      flowOf(12, (t) => 2 * sine(t)),
    );

    expect(breaths.start[0]).toBe(75);
    expect(breaths.inspiratoryVolume[0]).toBeCloseTo((2 * 0.6 * 1.5) / Math.PI, 2);
  });

  it("keeps a breath whole when flow dips below zero for less than 1.0 s", () => {
    // A 0.4 s dip to -0.05 L/s in the middle of an in-breath crosses both thresholds. A dip in
    // the first in-breath would add an onset, because no earlier onset falls within 1.0 s of it. So
    // the dips start in the second in-breath.
    const dipped = (t: number): number => {
      const phase = t % 3;

      return t > 3 && phase > 0.5 && phase < 0.9 ? -0.05 : sine(t);
    };

    expect(detectBreaths(...twice(flowOf(60, dipped))).start).toHaveLength(18);
  });

  it("counts flow of exactly the threshold as a crossing", () => {
    const square = (t: number): number => (t % 3 < 1.5 ? BREATH_THRESHOLD : -BREATH_THRESHOLD);

    expect(detectBreaths(...twice(flowOf(60, square))).start).toHaveLength(18);
  });

  it("finds no breaths in flow that stays inside the thresholds", () => {
    expect(detectBreaths(...twice(flowOf(60, (t) => 0.005 * Math.sin(t)))).start).toHaveLength(0);
  });
});

describe("FlowFilter", () => {
  const smooth = (flow: Float64Array): Float64Array => new FlowFilter().filter(flow, FLOW);

  it("averages five samples, and fewer at the ends", () => {
    // FLOW's step is 0.002 L/s, so these are digital values 0, 5, 10, 15, 20, 25.
    const flow = Float64Array.from([0, 0.01, 0.02, 0.03, 0.04, 0.05]);
    const smoothed = smooth(flow);

    expect(smoothed[0]).toBeCloseTo(0.01, 9);
    expect(smoothed[2]).toBeCloseTo(0.02, 9);
    expect(smoothed[5]).toBeCloseTo(0.04, 9);
  });

  // Computes the filter with one clamped window per sample.
  const reference = (flow: Float64Array): number[] =>
    Array.from(flow, (_, i) => {
      const window = Array.from(flow.subarray(Math.max(0, i - 2), i + 3), (v) =>
        Math.round(v / 0.002),
      );
      const average = window.reduce((sum, v) => sum + v, 0) / window.length;

      return ((average + 1000) * 5) / 2500 - 2;
    });

  it.each([0, 1, 2, 3, 4, 5, 6, 40])(
    "returns the clamped-window average of every sample for a %i-sample input",
    (length) => {
      const flow = Float64Array.from({ length }, (_, i) => 0.002 * ((i * 37) % 23) - 0.02);

      expect(Array.from(smooth(flow))).toEqual(reference(flow));
    },
  );

  // Computes the filter one sample at a time, with the arithmetic in the order that `FlowFilter`
  // documents: recover each digital value, average a clamped window, convert the average to L/s.
  function oneAtATime(flow: Float64Array): Float64Array {
    const digital = flow.map((value) => Math.round(((value - -2) * 2500) / 5 + -1000));

    return flow.map((_, i) => {
      const lo = Math.max(0, i - 2);
      const hi = Math.min(flow.length - 1, i + 2);
      let sum = 0;

      for (let j = lo; j <= hi; j += 1) {
        sum += digital[j] ?? 0;
      }

      return ((sum / (hi - lo + 1) - -1000) * 5) / 2500 + -2;
    });
  }

  it("returns the same bits as a filter that computes one sample at a time", async () => {
    // The generator produces flow between two digital steps and missing samples, because those
    // inputs expose a different order of arithmetic.
    const anySample = fc.oneof(
      { weight: 8, arbitrary: fc.double({ min: -2, max: 3, noNaN: true }) },
      { weight: 1, arbitrary: fc.constant(Number.NaN) },
    );

    // Every run uses the same `FlowFilter`, as a worker does for every BRP file, so each run reuses
    // arrays that earlier runs of other lengths wrote.
    const flowFilter = new FlowFilter();

    await fc.assert(
      // simdkit processes 1,024 samples at a time, so the long inputs reach its second pass.
      fc.property(
        fc.oneof(
          fc.array(anySample, { maxLength: 400 }),
          fc.array(anySample, { minLength: 1100, maxLength: 1300 }),
        ),
        (samples) => {
          const flow = Float64Array.from(samples);

          // `toEqual` compares the arrays with `Object.is`, so NaN equals NaN and -0 differs from 0.
          expect(flowFilter.filter(flow, FLOW)).toEqual(oneAtATime(flow));
        },
      ),
    );
  });

  it("returns the same average after a call with a longer input", () => {
    const flowFilter = new FlowFilter();
    const short = Float64Array.from([0.01, 0.02, 0.03]);
    const expected = Array.from(flowFilter.filter(short, FLOW));

    flowFilter.filter(new Float64Array(50).fill(1), FLOW);

    expect(Array.from(flowFilter.filter(short, FLOW))).toEqual(expected);
  });

  it("returns NaN for the five averages that include a missing sample", () => {
    const flow = new Float64Array(12).fill(0.1);

    flow[6] = Number.NaN;

    expect(Array.from(smooth(flow), Number.isNaN)).toEqual(
      Array.from({ length: 12 }, (_, i) => i >= 4 && i <= 8),
    );
  });
});

const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

// Compares detected breaths with synthesize's rows. detectBreaths puts an onset just after the
// last sample of smoothed flow at or below zero. After a pause, smoothed noise can stay just above
// zero for a few samples, so an onset can come up to about 0.55 s early. Smoothing also lowers a
// half sine's peak, most for the short breaths before a pause.
function expectNear(actual: readonly BreathRow[], expected: readonly BreathRow[]): void {
  expect(actual).toHaveLength(expected.length);

  const pairs = actual.map((row, i) => ({ row, want: expected[i] }));
  const ratio = (field: "amplitude" | "inspiratory_volume"): number[] =>
    pairs.map(({ row, want }) => row[field] / (want?.[field] ?? Number.NaN));

  for (const { row, want } of pairs) {
    expect({ segment: row.segment, session: row.session }).toEqual({
      segment: want?.segment,
      session: want?.session,
    });
    expect(
      Math.abs(row.ts.epochMilliseconds - (want?.ts.epochMilliseconds ?? Number.NaN)),
    ).toBeLessThanOrEqual(600);
  }

  for (const field of ["amplitude", "inspiratory_volume"] as const) {
    expect(median(ratio(field))).toBeGreaterThan(0.98);
    expect(Math.min(...ratio(field))).toBeGreaterThan(0.8);
    expect(Math.max(...ratio(field))).toBeLessThan(1.01);
  }
}

describe("BreathReader.read", () => {
  it.each<[string, EdgeCaseName[], number]>([
    ["plain nights", [], 2],
    ["a night with many mask-on periods", [EdgeCaseName.ManyPeriods], 0],
  ])("matches synthesize's breath rows for %s", async (_, cases, nights) => {
    const { planned, files, rows } = synthesizedNights(cases, nights);
    const core = folderCore(await writeFolder(files));

    for (const plan of planned) {
      const { blocks } = (await breathReader(core).read(plan))._unsafeUnwrap();

      expectNear(
        toBreathRows(plan.night, blocks),
        rows.breaths.filter((row) => row.night.equals(plan.night)),
      );
    }
  });

  it("returns a read_failed error with the path of a missing BRP file", async () => {
    const { planned, files } = synthesizedNights([], 1);
    const [first] = planned;
    const brp = first?.segments[0]?.brp.path;

    if (first === undefined || brp === undefined) {
      throw new Error("expected a night with a BRP file");
    }

    const core = folderCore(await writeFolder(files.filter(({ path }) => path !== brp)));

    expect((await breathReader(core).read(first))._unsafeUnwrapErr()).toMatchObject({
      kind: "read_failed",
      path: brp,
    });
  });
});
