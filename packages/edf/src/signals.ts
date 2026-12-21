import type { Result } from "neverthrow";
import type { EdfFileHeaders, EdfReadError } from "./header.ts";
import { layoutOf, signalReader, type Layout } from "./layout.ts";

export type { EdfSamples, RecordRange } from "./layout.ts";

// Decodes one signal's samples from `view`, for the records from `fromRecord` up to `toRecord`.
// Returns the samples in physical units, with NaN for a value outside the signal's digital range.
function decode(
  view: DataView,
  layout: Layout,
  fromRecord: number,
  toRecord: number,
): Float64Array {
  const { stride, offset, perRecord: per, digitalMin, digitalMax, physicalMin, scale } = layout;
  const values = new Float64Array((toRecord - fromRecord) * per);
  let i = 0;
  // `outside` goes negative when any sample falls outside the digital range. The code checks it
  // once, after the loop, because a range check on every sample can slow the loop: V8 runs it
  // about 2x slower when it compiles the loop before it has seen an out-of-range sample. The
  // header's digital fields are at most 8 characters, so `digital - digitalMin` and
  // `digitalMax - digital` fit in an int32, and a negative one keeps `outside` negative after the
  // bitwise OR.
  let outside = 0;

  for (let record = fromRecord; record < toRecord; record += 1) {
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

    for (let record = fromRecord; record < toRecord; record += 1) {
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

  return values;
}

// A browser bundle loads these functions. Node loads the ones in signals.node.ts.
export const { readSignals, readRecords } = signalReader((bytes, layout) =>
  decode(
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    layout,
    0,
    Math.floor(bytes.length / layout.stride),
  ),
);

/** Holds the lowest and highest value of each bucket, in physical units. */
export type SampleExtents = { min: number[]; max: number[] };

/**
 * Reads one signal's samples from record bytes. A view decodes samples only when a caller calls
 * `values` or `extents`. A position is a sample's index among the signal's samples in the bytes,
 * starting at 0. Both methods require `0 <= from <= to <= length`, and `to` is exclusive.
 */
export type SignalView = {
  /** `length` is the number of the signal's samples in the bytes. */
  length: number;
  /**
   * Returns the samples from `from` up to `to` in physical units, with NaN for a value outside the
   * signal's digital range.
   */
  values: (from: number, to: number) => number[];
  /**
   * Splits the samples from `from` up to `to` into buckets of `perBucket` samples and returns each
   * bucket's lowest and highest value. The last bucket can hold fewer samples. The method ignores
   * a value outside the signal's digital range, and returns NaN for both the lowest and the
   * highest value of a bucket whose values are all outside the range.
   */
  extents: (from: number, to: number, perBucket: number) => SampleExtents;
};

function viewOf(view: DataView, layout: Layout): SignalView {
  const { stride, offset, perRecord: per, digitalMin, digitalMax, physicalMin, scale } = layout;
  const physical = (digital: number): number => physicalMin + (digital - digitalMin) * scale;

  return {
    length: Math.floor(view.byteLength / stride) * per,
    values: (from, to) => {
      // `decode` reads whole records, so `values` decodes the records that contain the samples
      // from `from` up to `to` and cuts the result to those samples.
      const fromRecord = Math.floor(from / per);
      const decoded = decode(view, layout, fromRecord, Math.ceil(to / per));

      return Array.from(decoded.subarray(from - fromRecord * per, to - fromRecord * per));
    },
    // `extents` has its own loop, because it returns two values per bucket and `decode` would
    // convert every sample. The loop compares the stored 16-bit values, skips a value outside the
    // digital range, and converts only each bucket's lowest and highest value to physical units.
    extents: (from, to, perBucket) => {
      const min: number[] = [];
      const max: number[] = [];

      for (let edge = from; edge < to; edge += perBucket) {
        const end = Math.min(edge + perBucket, to);
        // `low` and `high` start outside the int16 range, so `low > high` after the loop means
        // that every value in the bucket was out of range.
        let low = 32_768;
        let high = -32_769;
        let position = edge;

        // The inner loop reads the part of the bucket that's in one record, so the code computes
        // the record's byte position once per record.
        while (position < end) {
          const record = Math.floor(position / per);
          const stop = Math.min(end, (record + 1) * per);
          const base = record * stride + offset - 2 * record * per;

          for (; position < stop; position += 1) {
            const digital = view.getInt16(base + 2 * position, true);

            if (digital >= digitalMin && digital <= digitalMax) {
              low = digital < low ? digital : low;
              high = digital > high ? digital : high;
            }
          }
        }

        const first = low > high ? Number.NaN : physical(low);
        const second = low > high ? Number.NaN : physical(high);

        // The lowest digital value is the highest physical one when the header's physical range
        // is inverted.
        min.push(Math.min(first, second));
        max.push(Math.max(first, second));
      }

      return { min, max };
    },
  };
}

/**
 * Returns a view of the samples of the signal named `label`. `bytes` holds only records and starts
 * at the first byte of a record, as in `readRecords`. The view returns the same values that
 * `readRecords` returns for the signal.
 */
export function signalView(
  bytes: Uint8Array,
  { signals }: Pick<EdfFileHeaders, "signals">,
  label: string,
): Result<SignalView, EdfReadError> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  return layoutOf(signals, label).map((layout) => viewOf(view, layout));
}
