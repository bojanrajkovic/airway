import { crc32 } from "node:zlib";
import { crc16 } from "../src/crc16.ts";
import { describe, expect, it } from "vitest";
import { FileChecksum } from "@airway/contract/derived/values";
import { badRecords, checkCompanion } from "../src/checksum.ts";
import { readHeader, type EdfFileHeaders } from "../src/header.ts";
import * as fc from "fast-check";
import { crc16 as crc16Signal, file, flow, plain, withSamples } from "./bytes.ts";

// plain() records hold two Flow samples and a Crc16, so each record is 6 bytes.
const RECORD_BYTES = 6;

// Sets each record's Crc16 to the CRC of the record's first 4 bytes, as the card does.
function signed(records: number[][]): Uint8Array {
  const bytes = withSamples(plain({ records: records.length.toString() }), records);
  const view = new DataView(bytes.buffer);
  const first = bytes.length - RECORD_BYTES * records.length;

  for (let start = first; start < bytes.length; start += RECORD_BYTES) {
    view.setUint16(start + 4, crc16(bytes.subarray(start, start + 4)), true);
  }

  return bytes;
}

const headersOf = (bytes: Uint8Array): EdfFileHeaders => readHeader(bytes)._unsafeUnwrap();

describe("badRecords", () => {
  it("returns an empty list when every Crc16 matches", () => {
    const bytes = signed([
      [1, 2, 0],
      [3, 4, 0],
      [5, 6, 0],
    ]);

    expect(badRecords(bytes, headersOf(bytes))).toEqual([]);
  });

  it("reports the number of each record whose bytes changed after its Crc16 was written", () => {
    const bytes = signed([
      [1, 2, 0],
      [3, 4, 0],
      [5, 6, 0],
    ]);
    const first = bytes.length - RECORD_BYTES * 3;

    bytes[first + RECORD_BYTES + 1] = (bytes[first + RECORD_BYTES + 1] ?? 0) ^ 0x10;

    expect(badRecords(bytes, headersOf(bytes))).toEqual([1]);
  });

  it("reports a record whose Crc16 is zero", () => {
    const bytes = withSamples(plain({ records: "1" }), [[1, 2, 0]]);

    expect(badRecords(bytes, headersOf(bytes))).toEqual([0]);
  });

  it("reports the same records as a check that computes each record's CRC in one call, for records of any size", async () => {
    // A record holds `samples` 2-byte Flow samples and a Crc16. simdkit folds a record's
    // whole 16-byte blocks, and `badRecords` computes the CRC of the remaining bytes in JavaScript.
    // simdkit processes 1,024 bytes at a time, so the long records reach code that the short
    // ones don't. A record with no samples holds only its Crc16.
    const anyFile = fc
      .record({
        samples: fc.oneof(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 2040, max: 2100 })),
        records: fc.integer({ min: 1, max: 12 }),
      })
      .chain(({ samples, records }) =>
        fc.record({
          samples: fc.constant(samples),
          values: fc.array(
            fc.array(fc.integer({ min: -32_768, max: 32_767 }), {
              minLength: samples + 1,
              maxLength: samples + 1,
            }),
            { minLength: records, maxLength: records },
          ),
          // Each entry flips one bit of the body. The bit can be in a Crc16.
          flips: fc.array(fc.nat({ max: records * (2 * samples + 2) * 8 - 1 }), { maxLength: 3 }),
        }),
      );

    await fc.assert(
      fc.property(anyFile, ({ samples, values, flips }) => {
        const size = 2 * samples + 2;
        const bytes = withSamples(
          plain({
            records: values.length.toString(),
            signals:
              samples === 0
                ? [crc16Signal]
                : [{ ...flow, samples: samples.toString() }, crc16Signal],
          }),
          values,
        );
        const first = bytes.length - size * values.length;
        const view = new DataView(bytes.buffer);

        for (let start = first; start < bytes.length; start += size) {
          view.setUint16(start + size - 2, crc16(bytes.subarray(start, start + size - 2)), true);
        }

        for (const bit of flips) {
          const at = first + Math.floor(bit / 8);

          bytes[at] = (bytes[at] ?? 0) ^ (1 << (bit % 8));
        }

        const expected = values
          .map((_, record) => first + record * size)
          .map((start) => ({
            crc: crc16(bytes.subarray(start, start + size - 2)),
            stored: view.getUint16(start + size - 2, true),
          }))
          .flatMap(({ crc, stored }, record) => (crc === stored ? [] : [record]));

        expect(badRecords(bytes, headersOf(bytes))).toEqual(expected);
      }),
    );
  });

  it("returns an empty list for a header-only file", () => {
    const bytes = file(plain({ records: "0" }), 0);

    expect(badRecords(bytes, headersOf(bytes))).toEqual([]);
  });
});

// Returns `values` as little-endian uint32s.
function littleEndian(...values: number[]): Uint8Array {
  const bytes = new Uint8Array(4 * values.length);
  const view = new DataView(bytes.buffer);

  values.forEach((value, i) => {
    view.setUint32(4 * i, value, true);
  });

  return bytes;
}

describe("checkCompanion", () => {
  const edf = signed([
    [1, 2, 0],
    [3, 4, 0],
  ]);
  const nightCrc = littleEndian(crc32(edf.subarray(0, 256)), crc32(edf.subarray(256)));

  it("matches a night file with its two CRC-32s, one over the first 256 bytes and one over the rest", () => {
    expect(checkCompanion(edf, nightCrc)).toBe(FileChecksum.Match);
  });

  it.each([
    ["the first 256 bytes", 10],
    ["the rest of the file", 770],
  ])("reports a mismatch after one byte of %s changes", (_, offset) => {
    const changed = edf.slice();

    changed[offset] = (changed[offset] ?? 0) ^ 0x01;

    expect(checkCompanion(changed, nightCrc)).toBe(FileChecksum.Mismatch);
  });

  it("matches a .crc that holds one CRC-32 of the whole file, as Identification.crc does", () => {
    const tgt = new TextEncoder().encode("#SRN 00000000000\n#PNA AirSense_11\n");

    expect(checkCompanion(tgt, littleEndian(crc32(tgt)))).toBe(FileChecksum.Match);
    expect(checkCompanion(tgt, littleEndian(crc32(tgt) ^ 1))).toBe(FileChecksum.Mismatch);
  });

  it.each([0, 3, 12])("reports a mismatch for a %i-byte .crc", (length) => {
    expect(checkCompanion(edf, new Uint8Array(length))).toBe(FileChecksum.Mismatch);
  });
});
