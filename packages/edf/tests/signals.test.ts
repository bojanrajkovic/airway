import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isReadable, readHeader, recordBytes } from "../src/header.ts";
import * as native from "../src/signals.node.ts";
import * as portable from "../src/signals.ts";
import { signalView, type RecordRange, type SignalView } from "../src/signals.ts";
import { readable } from "./readable.ts";
import { crc16, flow, plain, withSamples, type HeaderFields, type SignalFields } from "./bytes.ts";

// Leak's digital range is 0 to 100, so a digital -1 reads as NaN.
const leak: SignalFields = {
  label: "Leak.2s",
  unit: "L/s",
  physicalMin: "0",
  physicalMax: "2",
  digitalMin: "0",
  digitalMax: "100",
  samples: "1",
};
const fields = (records: number): HeaderFields =>
  plain({ records: records.toString(), signals: [flow, leak, crc16] });
// Each record has two Flow samples, one Leak sample, and a Crc16 sample that the reader skips.
const record = (n: number): number[] => [n, -n, n, 0x7f7f];

// Node loads signals.node.ts and a browser loads signals.ts, so the tests run against both.
describe.each([
  ["signals.ts", portable],
  ["signals.node.ts", native],
])("readSignals in %s", (_, { readSignals, readRecords }) => {
  it("scales digital values to physical units", () => {
    const bytes = withSamples(fields(2), [
      [1, -50, 50, 0],
      [32767, -32768, -1, 0],
    ]);
    const signals = readSignals(bytes, readable(bytes), ["Flow.40ms", "Leak.2s"])._unsafeUnwrap();

    // Flow: -655.36 + (digital + 32768) × 0.02. Leak: digital × 0.02.
    expect(Array.from(signals["Flow.40ms"])).toEqual([
      expect.closeTo(0.02, 10),
      expect.closeTo(-1, 10),
      expect.closeTo(655.34, 10),
      expect.closeTo(-655.36, 10),
    ]);
    expect(Array.from(signals["Leak.2s"])).toEqual([expect.closeTo(1, 10), Number.NaN]);
  });

  it("returns NaN for samples outside the digital range and scaled values for samples at its ends", () => {
    const bytes = withSamples(fields(4), [
      [0, 0, -1, 0],
      [0, 0, 0, 0],
      [0, 0, 100, 0],
      [0, 0, 101, 0],
    ]);
    const signals = readSignals(bytes, readable(bytes), ["Leak.2s"])._unsafeUnwrap();

    expect(Array.from(signals["Leak.2s"])).toEqual([
      Number.NaN,
      0,
      expect.closeTo(2, 10),
      Number.NaN,
    ]);
  });

  it("reads only the records in the given range", () => {
    const bytes = withSamples(
      fields(6),
      Array.from({ length: 6 }, (_, n) => record(n + 1)),
    );
    const file = readable(bytes);
    const full = readSignals(bytes, file, ["Flow.40ms"])._unsafeUnwrap()["Flow.40ms"];
    const part = readSignals(bytes, file, ["Flow.40ms"], { fromRecord: 3, toRecord: 5 });

    expect(part._unsafeUnwrap()["Flow.40ms"]).toEqual(full.subarray(6, 10));
  });

  it("reads the same samples from a range's bytes alone as from the whole file", () => {
    const bytes = withSamples(
      fields(6),
      Array.from({ length: 6 }, (_, n) => record(n + 1)),
    );
    const file = readable(bytes);
    const offset = (n: number): number => file.header.headerBytes + n * recordBytes(file);
    const labels = ["Flow.40ms", "Leak.2s"] as const;

    expect(readRecords(bytes.subarray(offset(3), offset(5)), file, labels)).toEqual(
      readSignals(bytes, file, labels, { fromRecord: 3, toRecord: 5 }),
    );
  });

  it("reads records past the header's count", () => {
    const bytes = withSamples(fields(2), [record(1), record(2), record(3)]);
    const leakValues = readSignals(bytes, readable(bytes), ["Leak.2s"])._unsafeUnwrap()["Leak.2s"];

    expect(Array.from(leakValues)).toEqual([
      expect.closeTo(0.02, 10),
      expect.closeTo(0.04, 10),
      expect.closeTo(0.06, 10),
    ]);
  });

  it("reads bytes that start at an odd offset", () => {
    const bytes = withSamples(fields(1), [record(5)]);
    const shifted = new Uint8Array(bytes.length + 1).subarray(1);

    shifted.set(bytes);

    const leakValues = readSignals(shifted, readable(shifted), ["Leak.2s"])._unsafeUnwrap();

    expect(leakValues["Leak.2s"][0]).toBeCloseTo(0.1, 10);
  });

  it.each<[RecordRange]>([
    [{ fromRecord: 2, toRecord: 1 }],
    [{ fromRecord: -1 }],
    [{ toRecord: 4 }],
    [{ fromRecord: 0.5 }],
  ])("rejects the range %j", (range) => {
    const bytes = withSamples(fields(3), [record(1), record(2), record(3)]);

    expect(readSignals(bytes, readable(bytes), ["Flow.40ms"], range)._unsafeUnwrapErr()).toEqual({
      kind: "range_out_of_bounds",
      fromRecord: range.fromRecord ?? 0,
      toRecord: range.toRecord ?? 3,
      records: 3,
    });
  });

  it("rejects bytes that end after the header", () => {
    const bytes = withSamples(fields(2), [record(1), record(2)]);
    const head = bytes.subarray(0, 1024);
    const file = readHeader(head, bytes.length)._unsafeUnwrap();

    if (!isReadable(file)) {
      throw new Error("expected a readable file");
    }

    expect(readSignals(head, file, ["Flow.40ms"])._unsafeUnwrapErr()).toEqual({
      kind: "bytes_too_short",
      needed: 1024 + 2 * 8,
      got: 1024,
    });
  });

  it("rejects a label that's missing from the file", () => {
    const bytes = withSamples(fields(1), [record(1)]);

    expect(readSignals(bytes, readable(bytes), ["Press.40ms"])._unsafeUnwrapErr()).toEqual({
      kind: "missing_signal",
      label: "Press.40ms",
    });
  });
});

describe("signalView", () => {
  // Pressure's digital range is 0 to 2000, so the generated values include some outside it.
  const press: SignalFields = {
    label: "Press.40ms",
    unit: "cmH2O",
    physicalMin: "0",
    physicalMax: "40",
    digitalMin: "0",
    digitalMax: "2000",
    samples: "3",
  };
  const digital = fc.integer({ min: -40, max: 2040 });
  // Each record has two Flow samples, three Press samples, one Leak sample, and a Crc16 sample.
  const anyRecords = fc.array(
    fc.tuple(digital, digital, digital, digital, digital, digital, digital),
    { minLength: 1, maxLength: 40 },
  );
  // Generates two positions from 0 to `length`, with the lower one first.
  const anyStretch = (length: number): fc.Arbitrary<[from: number, to: number]> =>
    fc
      .tuple(fc.nat({ max: length }), fc.nat({ max: length }))
      .map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
  const anyRead = anyRecords.chain((records) =>
    fc.record({
      records: fc.constant(records),
      stretch: anyStretch(3 * records.length),
      perBucket: fc.integer({ min: 1, max: 20 }),
    }),
  );

  type Read = { decoded: Float64Array; view: SignalView };

  /** Reads the pressure samples of `records` with `readRecords` and with a view. */
  function read(records: number[][]): Read {
    const bytes = withSamples(
      plain({ records: records.length.toString(), signals: [flow, press, leak, crc16] }),
      records,
    );
    const file = readable(bytes);
    const body = bytes.subarray(file.header.headerBytes);

    return {
      decoded: portable.readRecords(body, file, ["Press.40ms"])._unsafeUnwrap()["Press.40ms"],
      view: signalView(body, file, "Press.40ms")._unsafeUnwrap(),
    };
  }

  it("returns the values that readRecords returns for any stretch of samples", async () => {
    await fc.assert(
      fc.property(anyRead, ({ records, stretch: [from, to] }) => {
        const { decoded, view } = read(records);

        expect(view.length).toBe(decoded.length);
        expect(view.values(from, to)).toEqual(Array.from(decoded.subarray(from, to)));
      }),
    );
  });

  it("returns the lowest and highest in-range value of each bucket, and NaN for a bucket whose values are all out of range", async () => {
    await fc.assert(
      fc.property(anyRead, ({ records, stretch: [from, to], perBucket }) => {
        const { decoded, view } = read(records);
        const buckets = Array.from({ length: Math.ceil((to - from) / perBucket) }, (_, i) =>
          Array.from(
            decoded.subarray(from + i * perBucket, Math.min(from + (i + 1) * perBucket, to)),
          ).filter((value) => !Number.isNaN(value)),
        );

        expect(view.extents(from, to, perBucket)).toEqual({
          min: buckets.map((values) => (values.length === 0 ? Number.NaN : Math.min(...values))),
          max: buckets.map((values) => (values.length === 0 ? Number.NaN : Math.max(...values))),
        });
      }),
    );
  });

  it("returns the lower physical value as a bucket's min when the header's physical range is inverted", () => {
    const inverted = plain({
      records: "1",
      signals: [{ ...press, physicalMin: "40", physicalMax: "0", samples: "2" }, crc16],
    });
    const bytes = withSamples(inverted, [[0, 500, 0]]);
    const file = readable(bytes);
    const view = signalView(bytes.subarray(file.header.headerBytes), file, "Press.40ms");

    expect(view._unsafeUnwrap().extents(0, 2, 2)).toEqual({
      min: [expect.closeTo(30, 10)],
      max: [expect.closeTo(40, 10)],
    });
  });

  it("rejects a label that's missing from the file", () => {
    const bytes = withSamples(fields(1), [record(1)]);
    const file = readable(bytes);

    expect(
      signalView(bytes.subarray(file.header.headerBytes), file, "Press.40ms")._unsafeUnwrapErr(),
    ).toEqual({ kind: "missing_signal", label: "Press.40ms" });
  });
});

describe("signals.node.ts", () => {
  const int16 = fc.integer({ min: -32_768, max: 32_767 });
  // simdkit processes 1,024 samples at a time, and it reads a record's samples in place when the
  // record has 256 or more of them, so the long records reach code that the short ones don't.
  const anyRecords = fc.constantFrom(2, 300).chain((samples) =>
    fc.record({
      samples: fc.constant(samples),
      // Each record has `samples` Flow samples, one Leak sample, and a Crc16 sample.
      records: fc.array(fc.array(int16, { minLength: samples + 2, maxLength: samples + 2 }), {
        minLength: 1,
        maxLength: 8,
      }),
    }),
  );
  const both = (bytes: Uint8Array, labels: readonly string[]): Record<string, Float64Array>[] => {
    const body = bytes.subarray(readable(bytes).header.headerBytes);

    return [portable, native].map(({ readRecords }) =>
      readRecords(body, readable(bytes), labels)._unsafeUnwrap(),
    );
  };

  it("returns the same bits as signals.ts, including NaN for a value outside the digital range", async () => {
    await fc.assert(
      fc.property(anyRecords, ({ samples, records }) => {
        const signals = [{ ...flow, samples: samples.toString() }, leak, crc16];
        const bytes = withSamples(plain({ records: records.length.toString(), signals }), records);
        const [expected, actual] = both(bytes, ["Flow.40ms", "Leak.2s"]);

        // `toEqual` compares the arrays with `Object.is`, so NaN equals NaN and -0 differs from 0.
        expect(actual).toEqual(expected);
      }),
    );
  });

  it.each([
    ["above", "32768", "40000"],
    ["below", "-40000", "-32769"],
  ])("returns NaN for every sample when the digital range lies %s int16", (_, min, max) => {
    const signals = [{ ...leak, digitalMin: min, digitalMax: max }, crc16];
    const bytes = withSamples(plain({ records: "2", signals }), [
      [32_767, 0],
      [-32_768, 0],
    ]);
    const [expected, actual] = both(bytes, ["Leak.2s"]);

    expect(Array.from(expected?.["Leak.2s"] ?? [])).toEqual([Number.NaN, Number.NaN]);
    expect(actual).toEqual(expected);
  });
});
