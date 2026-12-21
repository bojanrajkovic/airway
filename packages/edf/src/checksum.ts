// Checks the card's two kinds of checksum: the Crc16 that ends each data record, and the .crc file
// beside Identification.tgt and some night files.
import { crc32 } from "node:zlib";
import { plan } from "simdkit/plan";
import { crc16 } from "./crc16.ts";
import { FileChecksum } from "@airway/contract/derived/values";
import { FIXED_BYTES, isReadable, recordBytes, type EdfFileHeaders } from "./header.ts";

// Returns x^power mod P, where P is the CRC's polynomial, x^16 + x^12 + x^5 + 1.
function xPower(power: number): bigint {
  let value = 1n;

  for (let i = 0; i < power; i += 1) {
    value <<= 1n;
    value ^= value >> 16n === 0n ? 0n : 0x1_10_21n;
  }

  return value;
}

const FOLD_BYTES = 16;
// Reads the first `folded` bytes of each record and writes 16 bytes for each record. A record's
// 16 bytes and the bytes that the plan read leave the same remainder when divided by P as
// polynomials. simdkit computes the 16 bytes with carry-less multiply instructions.
const FOLD = plan()
  .loadRuns("u8", { every: "recordBytes", at: 0, count: "folded" }, { records: "records" })
  .per("folded")
  .reduce({ state: { clmulFold: [xPower(192), xPower(128)] } });

/**
 * Returns the 0-based numbers of the records whose Crc16 sample differs from the
 * CRC-16/CCITT-FALSE of the record's other bytes. Each record stores its Crc16 in its last 2
 * bytes, little-endian. Returns an empty list unless `checkFileSize` returned the `read` verdict.
 */
export function badRecords(bytes: Uint8Array, headers: EdfFileHeaders): number[] {
  if (!isReadable(headers)) {
    return [];
  }

  const size = recordBytes(headers);
  const { records } = headers.size;
  const first = headers.header.headerBytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The Crc16 covers every byte of a record except the last 2. `folded` is the number of those
  // bytes that fill whole 16-byte blocks. simdkit folds only whole blocks.
  const covered = size - 2;
  const folded = covered - (covered % FOLD_BYTES);
  const { state } =
    folded === 0
      ? { state: new Uint8Array() }
      : FOLD.run(bytes.subarray(first), { recordBytes: size, folded, records });
  // The fold starts every CRC from 0, and the card's CRC starts from 0xFFFF. An XOR with a
  // constant converts one to the other. The constant is the CRC, started from 0, of two 0xFF
  // bytes followed by zeros up to the covered length.
  const offset = crc16(new Uint8Array(covered).fill(0xff, 0, 2), 0);
  const bad: number[] = [];

  for (let record = 0; record < records; record += 1) {
    const start = first + record * size;
    const end = start + covered;
    const head = crc16(state.subarray(record * FOLD_BYTES, (record + 1) * FOLD_BYTES), 0);
    // A record shorter than one block skips the fold, so `crc16` computes its whole CRC.
    const crc =
      folded === 0
        ? crc16(bytes.subarray(start, end))
        : crc16(bytes.subarray(start + folded, end), head) ^ offset;

    if (crc !== view.getUint16(end, true)) {
      bad.push(record);
    }
  }

  return bad;
}

/** Resolves to the outcome of comparing a file with its `.crc` file. */
export type CompanionCheck = Exclude<FileChecksum, FileChecksum.Unchecked>;

/**
 * Compares `bytes` with `crc`, the contents of the file's `.crc` file. The `.crc` holds
 * little-endian CRC-32s, and its length sets the format:
 *
 * - 8 bytes: one CRC-32 of the first 256 bytes and one of the rest, as in a night file's `.crc`.
 * - 4 bytes: one CRC-32 of the whole file, as in Identification.crc.
 *
 * Returns `mismatch` for a `.crc` of any other length.
 */
export function checkCompanion(bytes: Uint8Array, crc: Uint8Array): CompanionCheck {
  const view = new DataView(crc.buffer, crc.byteOffset, crc.byteLength);
  const matches =
    crc.length === 8
      ? view.getUint32(0, true) === crc32(bytes.subarray(0, FIXED_BYTES)) &&
        view.getUint32(4, true) === crc32(bytes.subarray(FIXED_BYTES))
      : crc.length === 4 && view.getUint32(0, true) === crc32(bytes);

  return matches ? FileChecksum.Match : FileChecksum.Mismatch;
}
