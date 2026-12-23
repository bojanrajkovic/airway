// Finds each signal's samples in a file's records. `signals.ts` and `signals.node.ts` share this
// code. Each passes in its own loop that decodes the samples.
import { getStep } from "./airsense.ts";
import {
  coversRecords,
  EdfFormatError,
  getRecordBytes,
  type EdfFileHeaders,
  type EdfSignalHeader,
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
 * Describes where one signal's samples are in a record and how a digital value scales to a
 * physical one.
 */
export type Layout = {
  /** `stride` is the number of bytes in one record. */
  stride: number;
  /** `offset` is the byte position of the signal's first sample in a record. */
  offset: number;
  perRecord: number;
  digitalMin: number;
  digitalMax: number;
  physicalMin: number;
  scale: number;
};

/**
 * Decodes one signal's samples from every whole record in `bytes`, which holds only records and
 * starts at the first byte of a record. Returns the samples in physical units, with NaN for a
 * value outside the signal's digital range.
 */
type Decode = (bytes: Uint8Array, layout: Layout) => Float64Array;

export function layoutOf(signals: readonly EdfSignalHeader[], label: string): Layout {
  const index = signals.findIndex((signal) => signal.label === label);
  const signal = signals[index];

  if (signal === undefined) {
    throw new EdfFormatError({ kind: "missing_signal", label });
  }

  return {
    stride: getRecordBytes({ signals }),
    // A record stores the signals' samples back to back, in header order.
    offset: signals
      .slice(0, index)
      .reduce((sum, { samplesPerRecord }) => sum + 2 * samplesPerRecord, 0),
    perRecord: signal.samplesPerRecord,
    digitalMin: signal.digitalMin,
    digitalMax: signal.digitalMax,
    physicalMin: Number(signal.physicalMin),
    scale: getStep(signal),
  };
}

/** The two functions that read samples. `createSignalReader` returns them for a given `Decode`. */
type SignalReader = {
  /**
   * Reads the samples of the signals named in `labels` and returns them in physical units, one
   * array per label.
   *
   * Reads every whole record on disk by default, including records past the header's count. The
   * machine marks a missing sample with a digital value outside the signal's digital range.
   * `readSignals` returns NaN for any such value. It skips the signals that aren't in `labels`,
   * such as Crc16.
   *
   * Throws an `EdfFormatError` when the file lacks one of the signals, when `range` is
   * reversed or extends outside the file's records, or when `bytes` ends before the range's last
   * record does.
   */
  readSignals: <L extends string>(
    bytes: Uint8Array,
    file: ReadableEdfFileHeaders,
    labels: readonly L[],
    range?: RecordRange,
  ) => EdfSamples<L>;
  /**
   * Reads the samples of the signals named in `labels` from `bytes`, which holds only records and
   * starts at the first byte of a record. The function decodes every whole record in `bytes`, as
   * `readSignals` does. Throws an `EdfFormatError` when the file lacks one of the signals.
   */
  readRecords: <L extends string>(
    bytes: Uint8Array,
    file: Pick<EdfFileHeaders, "signals">,
    labels: readonly L[],
  ) => EdfSamples<L>;
};

/** Returns `readSignals` and `readRecords` functions that decode each signal with `decode`. */
export function createSignalReader(decode: Decode): SignalReader {
  const readRecords: SignalReader["readRecords"] = <L extends string>(
    bytes: Uint8Array,
    { signals }: Pick<EdfFileHeaders, "signals">,
    labels: readonly L[],
  ) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the entries include every label
    Object.fromEntries(
      labels.map((label) => [label, decode(bytes, layoutOf(signals, label))]),
    ) as EdfSamples<L>;

  return {
    readRecords,
    readSignals: (bytes, file, labels, range = {}) => {
      const { records } = file.size;
      const { fromRecord = 0, toRecord = records } = range;

      if (
        !Number.isInteger(fromRecord) ||
        !Number.isInteger(toRecord) ||
        fromRecord < 0 ||
        fromRecord > toRecord ||
        toRecord > records
      ) {
        throw new EdfFormatError({ kind: "range_out_of_bounds", fromRecord, toRecord, records });
      }

      const getRecordOffset = (n: number): number =>
        file.header.headerBytes + n * getRecordBytes(file);

      coversRecords(bytes, file, toRecord);

      return readRecords(
        bytes.subarray(getRecordOffset(fromRecord), getRecordOffset(toRecord)),
        file,
        labels,
      );
    },
  };
}
