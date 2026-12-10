import { err, ok, type Result } from "neverthrow";
import { step } from "./airsense.ts";
import {
  coversRecords,
  recordBytes,
  type EdfFileHeaders,
  type EdfReadError,
  type ReadableEdfFileHeaders,
} from "./header.ts";

/**
 * Selects the records to read. Records are numbered from 0, and the range ends just before
 * `toRecord`, as in `Array.slice`.
 */
export type RecordRange = { fromRecord?: number; toRecord?: number };

/** Maps each signal label to that signal's samples in physical units, across every record. */
export type EdfSamples<L extends string> = Readonly<Record<L, Float64Array>>;

/**
 * Reads the samples of the signals named in `labels` and returns them in physical units, one
 * array per label.
 *
 * Reads every whole record on disk by default, including records past the header's count. The
 * machine marks a missing sample with a digital value outside the signal's digital range.
 * `readSignals` returns NaN for any such value. It skips the signals that aren't in `labels`, such
 * as Crc16.
 */
export function readSignals<L extends string>(
  bytes: Uint8Array,
  file: ReadableEdfFileHeaders,
  labels: readonly L[],
  range: RecordRange = {},
): Result<EdfSamples<L>, EdfReadError> {
  const { records } = file.size;
  const { fromRecord = 0, toRecord = records } = range;

  if (
    !Number.isInteger(fromRecord) ||
    !Number.isInteger(toRecord) ||
    fromRecord < 0 ||
    fromRecord > toRecord ||
    toRecord > records
  ) {
    return err({ kind: "range_out_of_bounds", fromRecord, toRecord, records });
  }

  const record = (n: number): number => file.header.headerBytes + n * recordBytes(file);

  return coversRecords(bytes, file, toRecord).andThen(() =>
    readRecords(bytes.subarray(record(fromRecord), record(toRecord)), file, labels),
  );
}

/**
 * Reads the samples of the signals named in `labels` from `bytes`, which holds only records and
 * starts at the first byte of a record. A caller that read part of a file passes those bytes here.
 * The function decodes every whole record in `bytes`, as `readSignals` does.
 */
export function readRecords<L extends string>(
  bytes: Uint8Array,
  { signals }: Pick<EdfFileHeaders, "signals">,
  labels: readonly L[],
): Result<EdfSamples<L>, EdfReadError> {
  const stride = recordBytes({ signals });
  const records = Math.floor(bytes.length / stride);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // A record stores the signals' samples back to back, in header order.
  const offsets = signals.map((_, i) =>
    signals.slice(0, i).reduce((sum, signal) => sum + 2 * signal.samplesPerRecord, 0),
  );
  const result: Partial<Record<L, Float64Array>> = {};

  for (const label of labels) {
    const index = signals.findIndex((signal) => signal.label === label);
    const signal = signals[index];

    if (signal === undefined) {
      return err({ kind: "missing_signal", label });
    }

    const { samplesPerRecord: per, digitalMin, digitalMax } = signal;
    const physicalMin = Number(signal.physicalMin);
    const scale = step(signal);
    const values = new Float64Array(records * per);
    const offset = offsets[index] ?? 0;
    let i = 0;
    // `outside` goes negative when any sample falls outside the digital range. The code checks it
    // once, after the loop, because a range check on every sample can slow the loop: V8 runs it
    // about 2x slower when it compiles the loop before it has seen an out-of-range sample. The header's digital fields are at most 8 characters, so `digital - digitalMin` and
    // `digitalMax - digital` fit in an int32, and a negative one keeps `outside` negative after the
    // bitwise OR.
    let outside = 0;

    for (let record = 0; record < records; record += 1) {
      const start = record * stride + offset;

      for (let sample = 0; sample < per; sample += 1) {
        const digital = view.getInt16(start + 2 * sample, true);

        values[i] = physicalMin + (digital - digitalMin) * scale;
        outside |= (digital - digitalMin) | (digitalMax - digital);
        i += 1;
      }
    }

    if (outside < 0) {
      i = 0;

      for (let record = 0; record < records; record += 1) {
        const start = record * stride + offset;

        for (let sample = 0; sample < per; sample += 1) {
          const digital = view.getInt16(start + 2 * sample, true);

          if (digital < digitalMin || digital > digitalMax) {
            values[i] = Number.NaN;
          }

          i += 1;
        }
      }
    }

    result[label] = values;
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the loop sets a value for every label or returns an error
  return ok(result as EdfSamples<L>);
}
