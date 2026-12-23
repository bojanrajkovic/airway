import {
  getDataSignals,
  type DataLabel,
  type EdfAnnotationFileType,
  type EdfFileType,
  type EdfSignalFileType,
} from "./airsense.ts";
import { readAnnotations, type EdfAnnotation } from "./annotations.ts";
import { findBadRecords } from "./checksum.ts";
import {
  EdfFormat,
  EdfFormatError,
  isReadable,
  readHeader,
  type EdfFileHeaders,
  type EdfHeader,
  type EdfSignalHeader,
  type EdfWarning,
} from "./header.ts";
// Imports the Node file directly, because a relative import doesn't go through the package's
// `exports`, which pick the Node or browser version.
import { readSignals, type EdfSamples } from "./signals.node.ts";

/** Lists the fields that `readEdf` returns for every file, both signal files and annotation files. */
type EdfFileBase = {
  header: EdfHeader;
  /** Lists the signal headers as the file declares them, in file order. */
  signals: readonly EdfSignalHeader[];
  /**
   * Stores the number of whole records on disk. This number can exceed the number that the header
   * declares.
   */
  records: number;
  /** Lists the 0-based numbers of the records whose Crc16 doesn't match the record's bytes. */
  badRecords: number[];
  warnings: EdfWarning[];
};

/** Describes a whole file that stores samples. `samples` has one array for each data signal. */
export type EdfSignalFile<L extends string> = EdfFileBase & { samples: EdfSamples<L> };

/** Describes a whole file that stores annotations. */
export type EdfAnnotationFile = EdfFileBase & { annotations: EdfAnnotation[] };

/**
 * Resolves to the whole file that `readEdf` returns for the file type `F`. For a signal file
 * type, the file has `samples`, keyed by the type's data labels. For an annotation file type, the
 * file has `annotations`.
 */
export type EdfFile<F extends EdfFileType> = F extends EdfSignalFileType
  ? EdfSignalFile<DataLabel<F>>
  : EdfAnnotationFile;

// Checks a file's headers against `type`. The format and the record length must match, and the
// file must declare every signal that `type` lists. A file may declare signals that `type` doesn't
// list.
function checkType(headers: EdfFileHeaders, type: EdfFileType): void {
  const { format, recordSeconds } = headers.header;

  if (format !== type.header.format) {
    throw new EdfFormatError({
      kind: "format_mismatch",
      expected: type.header.format,
      got: format,
    });
  }

  if (recordSeconds !== type.header.recordSeconds) {
    throw new EdfFormatError({
      kind: "record_length_mismatch",
      expected: type.header.recordSeconds,
      got: recordSeconds,
    });
  }

  const labels = new Set(headers.signals.map((signal) => signal.label));
  const missing = type.signals.find((signal) => !labels.has(signal.label));

  if (missing !== undefined) {
    throw new EdfFormatError({ kind: "missing_signal", label: missing.label });
  }
}

/**
 * Reads one whole file of the kind that `type` describes: its main header, its signal headers,
 * and its samples or annotations. `bytes` must hold the whole file.
 *
 * Throws an `EdfFormatError` when:
 *
 * - the header or an annotation doesn't parse
 * - the file's format or record length differs from `type`
 * - the file lacks one of the signals that `type` lists
 * - `checkFileSize` rejects the file
 *
 * For a file that contains only a header, `readEdf` returns a result with `records` set to 0.
 *
 * For a signal file, `labels` names the data signals to decode, and `samples` contains only those
 * signals. When `labels` is left out, `readEdf` decodes every data signal of `type`. The checks
 * above apply to every signal of `type`, including signals that `labels` leaves out.
 */
export function readEdf<F extends EdfSignalFileType, L extends DataLabel<F> = DataLabel<F>>(
  bytes: Uint8Array,
  type: F,
  labels?: readonly L[],
): EdfSignalFile<L>;
export function readEdf<F extends EdfAnnotationFileType>(bytes: Uint8Array, type: F): EdfFile<F>;
export function readEdf(
  bytes: Uint8Array,
  type: EdfFileType,
  labels?: readonly string[],
): EdfSignalFile<string> | EdfAnnotationFile;
export function readEdf(
  bytes: Uint8Array,
  type: EdfFileType,
  requested?: readonly string[],
): EdfSignalFile<string> | EdfAnnotationFile {
  const headers = readHeader(bytes);

  checkType(headers, type);

  const { header, signals, size, warnings } = headers;

  if (size.verdict === "reject") {
    throw new EdfFormatError({ kind: "size_rejected", reason: size.reason });
  }

  const base: EdfFileBase = {
    header,
    signals,
    records: size.records,
    badRecords: findBadRecords(bytes, headers),
    warnings,
  };

  if (type.header.format === EdfFormat.EdfPlusD) {
    // Skips parsing for a file that holds only a header.
    return { ...base, annotations: isReadable(headers) ? readAnnotations(bytes, headers) : [] };
  }

  const labels = requested ?? getDataSignals(type).map((signal) => signal.label);
  const samples = isReadable(headers)
    ? readSignals(bytes, headers, labels)
    : Object.fromEntries(labels.map((label) => [label, new Float64Array()]));

  return { ...base, samples };
}
