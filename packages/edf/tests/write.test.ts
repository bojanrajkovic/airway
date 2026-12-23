import { computeCrc16 } from "../src/crc16.ts";
import { describe, expect, it } from "vitest";
import { AIRSENSE, type DataLabel, type EdfSignalFileType } from "../src/airsense.ts";
import {
  EdfWriteError,
  samplesFor,
  writeAnnotations,
  writeSignals,
  type EdfWriteReason,
  type PerFileHeader,
} from "../src/write.ts";
import { readAnnotations } from "../src/annotations.ts";
import { findBadRecords } from "../src/checksum.ts";
import type { EdfSamples } from "../src/signals.ts";
import { readable } from "./readable.ts";

const header: PerFileHeader = {
  start: Temporal.PlainDateTime.from("2030-01-07T22:15:03"),
  patient: "X X X Synthetic",
  recording: "Startdate 07-JAN-2030 X X SYNTHETIC-0001",
};

// Returns `records` records of a constant value for every signal of a file.
const filled = <F extends EdfSignalFileType>(
  file: F,
  records: number,
  value = 1,
): EdfSamples<DataLabel<F>> =>
  samplesFor(file, (signal) => new Float64Array(records * signal.samplesPerRecord).fill(value));

const ascii = (bytes: Uint8Array, from: number, width: number): string =>
  new TextDecoder().decode(bytes.subarray(from, from + width));

// Returns `count` stored int16 values, starting at byte `from`.
function stored(bytes: Uint8Array, from: number, count: number): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  return Array.from({ length: count }, (_, i) => view.getInt16(from + 2 * i, true));
}

describe("writeSignals", () => {
  const bytes = writeSignals(AIRSENSE.pld, header, filled(AIRSENSE.pld, 3));

  it("puts the main header fields at their offsets, padded with spaces", () => {
    expect(ascii(bytes, 0, 8)).toBe("0       ");
    expect(ascii(bytes, 168, 16)).toBe("07.01.3022.15.03");
    expect(ascii(bytes, 184, 8)).toBe("2816    ");
    expect(ascii(bytes, 192, 44)).toBe("EDF".padEnd(44));
    expect(ascii(bytes, 236, 8)).toBe("3       ");
    expect(ascii(bytes, 244, 8)).toBe("60.00   ");
    expect(ascii(bytes, 252, 4)).toBe("10  ");
  });

  it("writes the signal headers as the list declares them", () => {
    expect(readable(bytes).signals).toEqual(AIRSENSE.pld.signals);
  });

  it("is exactly the header plus the records", () => {
    const recordBytes = 2 * (9 * 30 + 1);

    expect(bytes.length).toBe(2816 + 3 * recordBytes);
  });

  it("pads text by bytes, so the fields after a UTF-8 °C stay in place", () => {
    const str = writeSignals(AIRSENSE.str, header, filled(AIRSENSE.str, 1));
    const { signals } = readable(str);
    const temp = signals.find((signal) => signal.label === "S.Temp");

    expect(temp).toMatchObject({ unit: "°C", physicalMin: "16.00", digitalMax: 300 });
    expect(signals.at(-1)?.label).toBe("Crc16");
  });

  it("rounds to the step and clamps to the digital range", () => {
    const values = filled(AIRSENSE.brp, 1, 0);

    values["Flow.40ms"].set([0.1234, -5, 9]);
    const brp = writeSignals(AIRSENSE.brp, header, values);

    // Flow's step is 0.002 L/s, and 0 L/s is digital 0. Flow's samples follow the 1024-byte header.
    expect(stored(brp, 1024, 3)).toEqual([62, -1000, 1500]);
  });

  it("writes NaN as -1 where -1 is outside the digital range", () => {
    const values = filled(AIRSENSE.sad, 1, Number.NaN);
    const sad = writeSignals(AIRSENSE.sad, header, values);

    // Pulse's 60 samples follow the 1024-byte header.
    expect(stored(sad, 1024, 60).every((value) => value === -1)).toBe(true);
  });

  it.each<[string, number, EdfWriteReason]>([
    ["a partial record", 31, { kind: "partial_record", label: "Leak.2s", samples: 31 }],
    [
      "signals with different record counts",
      60,
      { kind: "uneven_signals", label: "Leak.2s", records: 2, expected: 3 },
    ],
  ])("rejects %s", (_case, leakSamples, reason) => {
    const values = { ...filled(AIRSENSE.pld, 3), "Leak.2s": new Float64Array(leakSamples) };

    expect(() => writeSignals(AIRSENSE.pld, header, values)).toThrow(new EdfWriteError(reason));
  });

  it("ends each record with the CRC-16/CCITT-FALSE of its bytes, as the machine does", () => {
    const recordBytes = 2 * (9 * 30 + 1);

    for (let record = 0; record < 3; record += 1) {
      const start = 2816 + record * recordBytes;
      const body = bytes.subarray(start, start + recordBytes - 2);
      const stored = new DataView(bytes.buffer).getUint16(start + recordBytes - 2, true);

      expect(stored).toBe(computeCrc16(body));
    }

    expect(findBadRecords(bytes, readable(bytes))).toEqual([]);
  });

  it("throws missing_not_representable for NaN where -1 is in the digital range", () => {
    const values = filled(AIRSENSE.brp, 1, 0);

    values["Flow.40ms"].set([Number.NaN]);

    expect(() => writeSignals(AIRSENSE.brp, header, values)).toThrow(
      new EdfWriteError({ kind: "missing_not_representable", label: "Flow.40ms" }),
    );
  });

  it("throws field_too_long for text longer than its field", () => {
    const long = { ...header, patient: "x".repeat(81) };

    expect(() => writeSignals(AIRSENSE.pld, long, filled(AIRSENSE.pld, 1))).toThrow(
      new EdfWriteError({ kind: "field_too_long", field: "patient", value: long.patient }),
    );
  });
});

describe("writeAnnotations", () => {
  const annotations = [
    { onset: 0, duration: 0, label: "Recording starts" },
    { onset: 12_345, duration: 18, label: "Obstructive Apnea" },
    { onset: 20_000, duration: 9, label: "Hypopnea" },
  ];
  const bytes = writeAnnotations(AIRSENSE.eve, header, annotations);

  it("round-trips annotations, one per record", () => {
    const file = readable(bytes);

    expect(readAnnotations(bytes, file)).toEqual(annotations);
    expect(file.header).toMatchObject({ format: "EDF+D", recordSeconds: 0 });
    expect(file.size.records).toBe(3);
    expect(findBadRecords(bytes, file)).toEqual([]);
  });

  it("is exactly the header plus 40-byte records", () => {
    expect(bytes.length).toBe(768 + 3 * 40);
  });

  it("throws annotation_too_long for an annotation longer than one record", () => {
    // This annotation takes 39 bytes with the timekeeping entry, and a record has room for 38.
    const long = { onset: 1_234_567.75, duration: 30, label: "Obstructive Apnea" };

    expect(() => writeAnnotations(AIRSENSE.eve, header, [long])).toThrow(
      new EdfWriteError({ kind: "annotation_too_long", annotation: long }),
    );
  });

  it("throws negative_onset for an onset before the file's start", () => {
    const early = { onset: -5, duration: 10, label: "Hypopnea" };

    expect(() => writeAnnotations(AIRSENSE.eve, header, [early])).toThrow(
      new EdfWriteError({ kind: "negative_onset", annotation: early }),
    );
  });
});
