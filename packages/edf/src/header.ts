import { checkFileSize, type FileSizeCheck } from "./size.ts";

/** Describes one signal with the values that its 256-byte signal header declares. */
export type EdfSignalHeader<L extends string = string> = {
  label: L;
  /** Contains an empty string when the header leaves the unit blank. */
  unit: string;
  /** Stores the header's text exactly as the machine writes it, such as `0.00` or `0`. */
  physicalMin: string;
  physicalMax: string;
  /** `digitalMin` and `digitalMax` bound the int16 values stored in the file. */
  digitalMin: number;
  digitalMax: number;
  samplesPerRecord: number;
};

/**
 * Lists the values that a header's reserved field can contain. The records of an `EDF+C` file are
 * contiguous in time, and an `EDF+D` file can have gaps between its records.
 */
export enum EdfFormat {
  Edf = "EDF",
  EdfPlusC = "EDF+C",
  EdfPlusD = "EDF+D",
}

/**
 * `readHeader` parses these fields from an EDF or EDF+ header. It skips the transducer and
 * prefiltering fields, which the card leaves blank.
 */
export type EdfHeader = {
  /** The reserved field reads `EDF` for plain EDF and `EDF+C` or `EDF+D` for EDF+. */
  format: EdfFormat;
  /** The machine writes the start time from the device clock, without a time zone. */
  start: Temporal.PlainDateTime;
  patient: string;
  recording: string;
  headerBytes: number;
  /** Equals -1 when the machine never filled in the record count. */
  declaredRecords: number;
  recordSeconds: number;
};

/** `readHeader` reports a contradiction in the header as a warning and keeps reading. */
export type EdfWarning =
  /** The recording field's `Startdate` names a different day from the header's start date. */
  { kind: "startdate_mismatch"; headerDate: Temporal.PlainDate; startdate: Temporal.PlainDate };

export type EdfFormatReason =
  /**
   * `bytes` ends before the header ends. `headerBytes` is the header's length, or 256 when `bytes`
   * is shorter than 256 bytes.
   */
  | { kind: "header_too_short"; headerBytes: number }
  | { kind: "bad_field"; field: string; value: string }
  | { kind: "missing_signal"; label: string }
  /** The file's format differs from the format of the file type that the caller expects. */
  | { kind: "format_mismatch"; expected: EdfFormat; got: EdfFormat }
  /** The file's record length in seconds differs from the file type's. */
  | { kind: "record_length_mismatch"; expected: number; got: number }
  /**
   * `checkFileSize` rejected the file because it has fewer whole records than its header declares,
   * or ends partway through a record.
   */
  | { kind: "size_rejected"; reason: "truncated" | "partial_record" }
  | { kind: "range_out_of_bounds"; fromRecord: number; toRecord: number; records: number }
  /** `bytes` ends before the file's last record, as when a caller passes only the header. */
  | { kind: "bytes_too_short"; needed: number; got: number }
  | { kind: "no_annotations" }
  /**
   * `tal` is a time-stamped annotation list (TAL) that breaks EDF+'s grammar. `record` is the
   * number of the record that contains it.
   */
  | { kind: "bad_annotation"; record: number; tal: string };

/**
 * Reports why a function in this package couldn't read a file. `reason` has the details. The cause
 * is one of these:
 *
 * - The file isn't valid EDF.
 * - The file doesn't match the file type that the caller expects.
 * - The caller asked for records or signals that the file lacks.
 */
export class EdfFormatError extends Error {
  override readonly name = "EdfFormatError";
  readonly kind: EdfFormatReason["kind"];
  /** The file's path. The functions in this package receive only bytes, so the caller sets `path`. */
  path: string | undefined = undefined;

  constructor(readonly reason: EdfFormatReason) {
    super(`EDF format error: ${JSON.stringify(reason)}`);
    this.kind = reason.kind;
  }
}

/**
 * Holds the main header, the signal headers in file order, the `checkFileSize` result, and any
 * warnings that `readHeader` produces.
 */
export type EdfFileHeaders = {
  header: EdfHeader;
  signals: readonly EdfSignalHeader[];
  size: FileSizeCheck;
  warnings: EdfWarning[];
};

/** `checkFileSize` says to read this file, so the file has whole records to decode. */
export type ReadableEdfFileHeaders = EdfFileHeaders & {
  size: Extract<FileSizeCheck, { verdict: "read" }>;
};

export const isReadable = (file: EdfFileHeaders): file is ReadableEdfFileHeaders =>
  file.size.verdict === "read";

/** Throws an `EdfFormatError` unless `bytes` covers every record before `toRecord`. */
export function coversRecords(bytes: Uint8Array, file: EdfFileHeaders, toRecord: number): void {
  const needed = file.header.headerBytes + toRecord * getRecordBytes(file);

  if (bytes.length < needed) {
    throw new EdfFormatError({ kind: "bytes_too_short", needed, got: bytes.length });
  }
}

/** Returns the number of bytes in one data record, including the Crc16. */
export const getRecordBytes = (file: { signals: readonly EdfSignalHeader[] }): number =>
  2 * file.signals.reduce((sum, signal) => sum + signal.samplesPerRecord, 0);

/** Every header starts with this many fixed bytes, which include the length of the whole header. */
export const FIXED_BYTES = 256;
const SIGNAL_BYTES = 256;
const isFormat = (value: string): value is EdfFormat =>
  Object.values<string>(EdfFormat).includes(value);
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
// The machine writes header text as UTF-8. The decoder replaces a byte that isn't valid UTF-8 with
// U+FFFD, so a stray byte can't fail the decode.
const decoder = new TextDecoder();

/** Sets whether `readNumber` accepts only a whole number or also a decimal. */
type NumberKind = "integer" | "decimal";

/** Reads a header's fixed-width, space-padded text fields in order. */
class FieldReader {
  private offset = 0;

  constructor(readonly bytes: Uint8Array) {}

  readString(width: number): string {
    const value = decoder.decode(this.bytes.subarray(this.offset, this.offset + width)).trim();

    this.offset += width;

    return value;
  }

  /** Reads a numeric field. `field` is the name that a `bad_field` error reports. */
  readNumber(field: string, width: number, kind: NumberKind = "integer"): number {
    return parseNumber(field, this.readString(width), kind);
  }

  /**
   * Reads one field for every signal. The signal headers list every signal's label, then every
   * signal's transducer, and so on for each field.
   */
  readColumn(signals: number, width: number): string[] {
    return Array.from({ length: signals }, () => this.readString(width));
  }
}

const createBadFieldError = (field: string, value: string): EdfFormatError =>
  new EdfFormatError({ kind: "bad_field", field, value });

function parseNumber(field: string, text: string, kind: NumberKind = "integer"): number {
  const value = Number(text);
  const valid =
    text !== "" && (kind === "integer" ? Number.isInteger(value) : Number.isFinite(value));

  if (!valid) {
    throw createBadFieldError(field, text);
  }

  return value;
}

// EDF+ reads two-digit years 85 to 99 as 19xx and the rest as 20xx.
const toFullYear = (yy: number): number => (yy >= 85 ? 1900 + yy : 2000 + yy);

function parseStart(date: string, time: string): Temporal.PlainDateTime {
  const d = /^(\d\d)\.(\d\d)\.(\d\d)$/v.exec(date);
  const t = /^(\d\d)\.(\d\d)\.(\d\d)$/v.exec(time);

  if (d === null) {
    throw createBadFieldError("start date", date);
  }

  if (t === null) {
    throw createBadFieldError("start time", time);
  }

  const fields = {
    year: toFullYear(Number(d[3])),
    month: Number(d[2]),
    day: Number(d[1]),
    hour: Number(t[1]),
    minute: Number(t[2]),
    second: Number(t[3]),
  };

  try {
    return Temporal.PlainDateTime.from(fields, { overflow: "reject" });
  } catch {
    throw createBadFieldError("start", `${date} ${time}`);
  }
}

// EDF+ starts the recording field with "Startdate 07-JAN-2030". Returns null for any other
// recording field.
function parseStartdate(recording: string): Temporal.PlainDate | null {
  const match = /^Startdate (\d\d)-([A-Z]{3})-(\d{4})(?: |$)/v.exec(recording);
  const month = MONTHS.indexOf(match?.[2] ?? "") + 1;

  if (match === null || month === 0) {
    return null;
  }

  try {
    return Temporal.PlainDate.from(
      { year: Number(match[3]), month, day: Number(match[1]) },
      { overflow: "reject" },
    );
  } catch {
    return null;
  }
}

function parseSignals(reader: FieldReader, count: number): EdfSignalHeader[] {
  const labels = reader.readColumn(count, 16);
  const formatFieldName = (signal: number, field: string): string =>
    `${labels[signal] ?? ""} ${field}`;
  const readIntegers = (field: string): number[] =>
    reader
      .readColumn(count, 8)
      .map((text, signal) => parseNumber(formatFieldName(signal, field), text));
  // Keeps each physical value as text so that it round-trips exactly, and parses the text only to
  // check that it's a number.
  const readPhysical = (field: string): string[] =>
    reader.readColumn(count, 8).map((text, signal) => {
      parseNumber(formatFieldName(signal, field), text, "decimal");

      return text;
    });

  reader.readColumn(count, 80); // transducer
  const units = reader.readColumn(count, 8);
  const physicalMin = readPhysical("physical minimum");
  const physicalMax = readPhysical("physical maximum");
  const digitalMin = readIntegers("digital minimum");
  const digitalMax = readIntegers("digital maximum");
  reader.readColumn(count, 80); // prefiltering
  const samplesPerRecord = readIntegers("samples per record");

  return labels.map((label, i): EdfSignalHeader => {
    const signal = {
      label,
      unit: units[i] ?? "",
      physicalMin: physicalMin[i] ?? "",
      physicalMax: physicalMax[i] ?? "",
      digitalMin: digitalMin[i] ?? 0,
      digitalMax: digitalMax[i] ?? 0,
      samplesPerRecord: samplesPerRecord[i] ?? 0,
    };

    // Scaling a sample divides by the digital range, so an empty range would divide by zero.
    if (signal.digitalMax <= signal.digitalMin) {
      throw createBadFieldError(
        `${label} digital range`,
        `${signal.digitalMin.toString()} to ${signal.digitalMax.toString()}`,
      );
    }

    if (signal.samplesPerRecord <= 0) {
      throw createBadFieldError(`${label} samples per record`, signal.samplesPerRecord.toString());
    }

    return signal;
  });
}

/**
 * Parses an EDF or EDF+ header and checks the file's size against it. `bytes` must contain the
 * whole header. `size` is the file's size on disk, and defaults to `bytes.length`.
 * Throws an `EdfFormatError` when `bytes` ends inside the header or when a field doesn't parse.
 */
export function readHeader(bytes: Uint8Array, size = bytes.length): EdfFileHeaders {
  if (bytes.length < FIXED_BYTES) {
    throw new EdfFormatError({ kind: "header_too_short", headerBytes: FIXED_BYTES });
  }

  const reader = new FieldReader(bytes);
  const version = reader.readString(8);
  const patient = reader.readString(80);
  const recording = reader.readString(80);
  const date = reader.readString(8);
  const time = reader.readString(8);
  const headerBytes = reader.readNumber("header bytes", 8);
  // Plain EDF leaves the reserved field blank; the card writes "EDF" there.
  const format = reader.readString(44).replace(/^$/v, EdfFormat.Edf);
  const declaredRecords = reader.readNumber("records", 8);
  const recordSeconds = reader.readNumber("record duration", 8, "decimal");
  const count = reader.readNumber("signals", 4);

  if (version !== "0") {
    throw createBadFieldError("version", version);
  }

  if (!isFormat(format)) {
    throw createBadFieldError("reserved", format);
  }

  if (declaredRecords < -1) {
    throw createBadFieldError("records", declaredRecords.toString());
  }

  if (recordSeconds < 0) {
    throw createBadFieldError("record duration", recordSeconds.toString());
  }

  if (count < 1 || headerBytes !== FIXED_BYTES + SIGNAL_BYTES * count) {
    throw createBadFieldError("header bytes", headerBytes.toString());
  }

  if (bytes.length < headerBytes) {
    throw new EdfFormatError({ kind: "header_too_short", headerBytes });
  }

  const header: EdfHeader = {
    format,
    start: parseStart(date, time),
    patient,
    recording,
    headerBytes,
    declaredRecords,
    recordSeconds,
  };
  const signals = parseSignals(reader, count);
  const stated = parseStartdate(header.recording);
  const day = header.start.toPlainDate();
  const warnings: EdfWarning[] =
    stated !== null && !stated.equals(day)
      ? [{ kind: "startdate_mismatch", headerDate: day, startdate: stated }]
      : [];
  const check = checkFileSize({
    size,
    headerBytes: header.headerBytes,
    recordBytes: getRecordBytes({ signals }),
    declaredRecords: header.declaredRecords,
  });

  return { header, signals, size: check, warnings };
}
