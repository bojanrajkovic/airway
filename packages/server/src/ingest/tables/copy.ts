// Encodes a night's sample and breath blocks in Postgres's binary COPY format.
import { PLD_SAMPLE_COLUMNS } from "@airway/contract/registry/signals";
import { fillPattern } from "simdkit/move";
import { plan } from "simdkit/plan";
import type { BreathBlock } from "../night/breaths.ts";
import type { SampleBlock } from "../night/samples.ts";

/** Lists the samples table's columns in the order that `encodeSampleRows` writes them. */
export const SAMPLE_COLUMNS = [
  "night",
  "segment",
  "session",
  "ts",
  ...PLD_SAMPLE_COLUMNS.map(([, column]) => column),
] as const;

/** Lists the breaths table's columns in the order that `encodeBreathRows` writes them. */
export const BREATH_COLUMNS = [
  "night",
  "segment",
  "session",
  "ts",
  "duration",
  "amplitude",
  "inspiratory_volume",
] as const;

// Binary COPY stores a date as days since 2000-01-01, and a timestamp as microseconds since
// 2000-01-01 UTC.
const PG_EPOCH = Temporal.PlainDate.from("2000-01-01");
const PG_EPOCH_MS = Date.UTC(2000, 0, 1);
// A row starts with a 2-byte field count. Each field is a 4-byte length and then its bytes.
const KEY_BYTES = 2 + (4 + 4) + (4 + 2) + (4 + 2) + (4 + 8);
const DOUBLE_BYTES = 4 + 8;

type Block = Pick<SampleBlock, "segment" | "session" | "ts">;

// simdkit runs each plan's loop with SIMD instructions. `TIMES` and `DOUBLES` each write one field
// of every row. `rowBytes` is the size of a row, and `at` is the field's position in the row.
const BIG_ENDIAN = { bigEndian: true };
// Truncates each time to a whole millisecond, as `new Date(ts)` does, and converts it to
// microseconds since the Postgres epoch.
const TIMES = plan()
  .load("f64")
  .cast("i64")
  .sub(PG_EPOCH_MS)
  .mul(1000)
  .storeRuns({ every: "rowBytes", at: KEY_BYTES - 8, count: 1 }, BIG_ENDIAN);
const DOUBLES = plan().load("f64").storeRuns({ every: "rowBytes", at: "at", count: 1 }, BIG_ENDIAN);
const ANY_NAN = plan()
  .load("f64")
  .isNaN()
  .as("nan")
  .reduce({ found: { any: "nan" } });

const hasNaN = (column: Float64Array): boolean => ANY_NAN.run(column, {}).found[0] === 1;

/**
 * Returns the rows of `block` as binary COPY tuples: the night, segment, session, and time, then
 * one double from each of `columns`.
 *
 * A full rebuild loads its nights about a third faster from binary rows than from COPY text,
 * because text makes the main thread format every number and timestamp as a string and makes
 * Postgres parse each one back.
 */
function encode(night: Temporal.PlainDate, block: Block, columns: readonly Float64Array[]): Buffer {
  // A null field is shorter than a double, so a block with a NaN has rows of different sizes.
  return columns.some(hasNaN)
    ? encodeEach(night, block, columns)
    : encodeFixed(night, block, columns);
}

// Encodes a block without a NaN. Its rows all have the same size and differ only in their time
// and their doubles. The function fills the buffer with copies of a row's constant bytes, and then
// one plan run per column writes that column's field into every row.
function encodeFixed(
  night: Temporal.PlainDate,
  block: Block,
  columns: readonly Float64Array[],
): Buffer {
  const rowBytes = KEY_BYTES + columns.length * DOUBLE_BYTES;
  const row = Buffer.alloc(rowBytes);
  let at = 0;

  at = row.writeInt16BE(4 + columns.length, at);
  at = row.writeInt32BE(4, at);
  at = row.writeInt32BE(PG_EPOCH.until(night).days, at);
  at = row.writeInt32BE(2, at);
  at = row.writeInt16BE(block.segment, at);
  at = row.writeInt32BE(2, at);
  at = row.writeInt16BE(block.session, at);
  row.writeInt32BE(8, at);

  for (const index of columns.keys()) {
    row.writeInt32BE(8, KEY_BYTES + index * DOUBLE_BYTES);
  }

  const rows = fillPattern(Buffer.allocUnsafe(block.ts.length * rowBytes), row);

  TIMES.run(block.ts, { rowBytes }, rows);

  for (const [index, column] of columns.entries()) {
    DOUBLES.run(column, { rowBytes, at: KEY_BYTES + index * DOUBLE_BYTES + 4 }, rows);
  }

  return rows;
}

// Encodes a block one row at a time, and writes NaN as null.
function encodeEach(
  night: Temporal.PlainDate,
  block: Block,
  columns: readonly Float64Array[],
): Buffer {
  const { days } = PG_EPOCH.until(night);
  const rows = Buffer.allocUnsafe(block.ts.length * (KEY_BYTES + columns.length * DOUBLE_BYTES));
  let at = 0;

  for (const [i, ts] of block.ts.entries()) {
    // `Math.trunc` drops a fraction of a millisecond, as `new Date(ts)` does.
    const micros = (Math.trunc(ts) - PG_EPOCH_MS) * 1000;

    at = rows.writeInt16BE(4 + columns.length, at);
    at = rows.writeInt32BE(4, at);
    at = rows.writeInt32BE(days, at);
    at = rows.writeInt32BE(2, at);
    at = rows.writeInt16BE(block.segment, at);
    at = rows.writeInt32BE(2, at);
    at = rows.writeInt16BE(block.session, at);
    at = rows.writeInt32BE(8, at);
    // Writes the 64-bit integer as two 32-bit halves, because `writeBigInt64BE` would allocate a
    // BigInt per row.
    at = rows.writeInt32BE(Math.floor(micros / 2 ** 32), at);
    at = rows.writeUInt32BE(micros >>> 0, at);

    for (const column of columns) {
      const value = column[i] ?? Number.NaN;

      if (Number.isNaN(value)) {
        at = rows.writeInt32BE(-1, at);
      } else {
        at = rows.writeInt32BE(8, at);
        at = rows.writeDoubleBE(value, at);
      }
    }
  }

  return rows.subarray(0, at);
}

/** Returns a sample block's rows as binary COPY tuples, in `SAMPLE_COLUMNS` order. Writes NaN as null. */
export function encodeSampleRows(night: Temporal.PlainDate, block: SampleBlock): Buffer {
  return encode(
    night,
    block,
    PLD_SAMPLE_COLUMNS.map(([, column]) => block.signals[column]),
  );
}

/** Returns a breath block's rows as binary COPY tuples, in `BREATH_COLUMNS` order. Writes NaN as null. */
export function encodeBreathRows(night: Temporal.PlainDate, block: BreathBlock): Buffer {
  return encode(night, block, [block.duration, block.amplitude, block.inspiratory_volume]);
}

// The signature, then a 4-byte flags field and a 4-byte header extension length, both zero.
const HEADER = Buffer.concat([Buffer.from("PGCOPY\n\u00FF\r\n\0", "latin1"), Buffer.alloc(8)]);
// A field count of -1 ends the data.
const TRAILER = Buffer.from([0xff, 0xff]);

/** Yields a binary COPY stream: the format's header, each buffer of tuples in `rows`, and the trailer. */
export function* generateBinaryCopy(rows: Iterable<Buffer>): Generator<Buffer> {
  yield HEADER;
  yield* rows;
  yield TRAILER;
}
