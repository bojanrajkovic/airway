import { computeCrc16 } from "./crc16.ts";
import {
  getDataSignals,
  getStep,
  type DataLabel,
  type EdfAnnotationFileType,
  type EdfFileType,
  type EdfSignalFileType,
} from "./airsense.ts";
import type { EdfAnnotation } from "./annotations.ts";
import { getRecordBytes, type EdfHeader, type EdfSignalHeader } from "./header.ts";
import type { EdfSamples } from "./signals.ts";

/** These header fields change from file to file. The file type sets the rest. */
export type PerFileHeader = Pick<EdfHeader, "start" | "patient" | "recording">;

export type EdfWriteReason =
  | { kind: "partial_record"; label: string; samples: number }
  | { kind: "missing_not_representable"; label: string }
  | { kind: "uneven_signals"; label: string; records: number; expected: number }
  | { kind: "field_too_long"; field: string; value: string }
  | { kind: "annotation_too_long"; annotation: EdfAnnotation }
  // The machine writes every onset at or after the file's start.
  | { kind: "negative_onset"; annotation: EdfAnnotation };

/** Reports values that an EDF file can't store. `reason` has the details. */
export class EdfWriteError extends Error {
  override readonly name = "EdfWriteError";
  readonly kind: EdfWriteReason["kind"];

  constructor(readonly reason: EdfWriteReason) {
    super(`EDF write error: ${reason.kind}`);
    this.kind = reason.kind;
  }
}

const HEADER_BYTES = 256;
const SIGNAL_HEADER_BYTES = 256;
// The machine marks "no value" with -1. digitize writes -1 in place of NaN.
const MISSING = -1;

const encoder = new TextEncoder();

/**
 * Builds the `EdfSamples` record for `file` by calling `getSamples` once for each signal except
 * Crc16.
 */
export const samplesFor = <F extends EdfSignalFileType>(
  file: F,
  getSamples: (signal: EdfSignalHeader<DataLabel<F>>) => Float64Array,
): EdfSamples<DataLabel<F>> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- getDataSignals lists every DataLabel<F>, but Object.fromEntries types its keys as string
  Object.fromEntries(
    getDataSignals(file).map((signal) => [signal.label, getSamples(signal)]),
  ) as EdfSamples<DataLabel<F>>;

/** Fills a header with fixed-width text fields, left-aligned and padded with spaces. */
class HeaderBuilder {
  readonly bytes: Uint8Array;
  private offset = 0;

  constructor(length: number) {
    this.bytes = new Uint8Array(length).fill(0x20);
  }

  // `width` is in bytes. "°C" is 3 bytes in UTF-8.
  addField(name: string, value: string, width: number): void {
    const encoded = encoder.encode(value);

    if (encoded.length > width) {
      throw new EdfWriteError({ kind: "field_too_long", field: name, value });
    }

    this.bytes.set(encoded, this.offset);
    this.offset += width;
  }
}

const padTwo = (value: number): string => value.toString().padStart(2, "0");

function writeHeader(file: EdfFileType, header: PerFileHeader, records: number): Uint8Array {
  const { signals } = file;
  const headerBytes = HEADER_BYTES + SIGNAL_HEADER_BYTES * signals.length;
  const builder = new HeaderBuilder(headerBytes);
  const { start } = header;
  // A field's offset follows from the widths of the fields before it, so order matters.
  const fields: [string, string, number][] = [
    ["version", "0", 8],
    ["patient", header.patient, 80],
    ["recording", header.recording, 80],
    ["start date", `${padTwo(start.day)}.${padTwo(start.month)}.${padTwo(start.year % 100)}`, 8],
    ["start time", `${padTwo(start.hour)}.${padTwo(start.minute)}.${padTwo(start.second)}`, 8],
    ["header bytes", headerBytes.toString(), 8],
    ["reserved", file.header.format, 44],
    ["records", records.toString(), 8],
    ["record duration", file.header.recordSeconds.toFixed(2), 8],
    ["signals", signals.length.toString(), 4],
    ...buildSignalFields(signals, "label", 16, (signal) => signal.label),
    ...buildSignalFields(signals, "transducer", 80, () => ""),
    ...buildSignalFields(signals, "unit", 8, (signal) => signal.unit),
    ...buildSignalFields(signals, "physical minimum", 8, (signal) => signal.physicalMin),
    ...buildSignalFields(signals, "physical maximum", 8, (signal) => signal.physicalMax),
    ...buildSignalFields(signals, "digital minimum", 8, (signal) => signal.digitalMin.toString()),
    ...buildSignalFields(signals, "digital maximum", 8, (signal) => signal.digitalMax.toString()),
    ...buildSignalFields(signals, "prefiltering", 80, () => ""),
    ...buildSignalFields(signals, "samples per record", 8, (signal) =>
      signal.samplesPerRecord.toString(),
    ),
    ...buildSignalFields(signals, "signal reserved", 32, () => ""),
  ];

  for (const [name, value, width] of fields) {
    builder.addField(name, value, width);
  }

  return builder.bytes;
}

function buildSignalFields(
  signals: readonly EdfSignalHeader[],
  name: string,
  width: number,
  getValue: (signal: EdfSignalHeader) => string,
): [string, string, number][] {
  return signals.map((signal) => [`${signal.label} ${name}`, getValue(signal), width]);
}

function digitize(signal: EdfSignalHeader, samples: Float64Array): Int16Array {
  const physicalMin = Number(signal.physicalMin);
  const size = getStep(signal);
  const missingAllowed = signal.digitalMin > MISSING || signal.digitalMax < MISSING;
  const digital = new Int16Array(samples.length);

  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i] ?? 0;

    if (Number.isNaN(value)) {
      if (!missingAllowed) {
        throw new EdfWriteError({ kind: "missing_not_representable", label: signal.label });
      }

      digital[i] = MISSING;
    } else {
      const rounded = Math.round(signal.digitalMin + (value - physicalMin) / size);

      digital[i] = Math.min(signal.digitalMax, Math.max(signal.digitalMin, rounded));
    }
  }

  return digital;
}

// Every record ends with its Crc16 sample, which is the CRC-16/CCITT-FALSE of the record's other
// bytes in little-endian order. The AirSense writes the same checksum.
function signRecords(bytes: Uint8Array, first: number, size: number): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (let start = first; start < bytes.length; start += size) {
    const end = start + size - 2;

    view.setUint16(end, computeCrc16(bytes.subarray(start, end)), true);
  }

  return bytes;
}

// Every signal must fill the same whole number of records.
function countRecords<F extends EdfSignalFileType>(
  file: F,
  values: EdfSamples<DataLabel<F>>,
): number {
  const counts: { label: string; records: number }[] = [];

  for (const signal of getDataSignals(file)) {
    const samples = values[signal.label];

    if (samples.length % signal.samplesPerRecord !== 0) {
      throw new EdfWriteError({
        kind: "partial_record",
        label: signal.label,
        samples: samples.length,
      });
    }

    counts.push({ label: signal.label, records: samples.length / signal.samplesPerRecord });
  }

  const [first] = counts;
  const expected = first?.records ?? 0;
  const uneven = counts.find(({ records }) => records !== expected);

  if (uneven !== undefined) {
    throw new EdfWriteError({ kind: "uneven_signals", ...uneven, expected });
  }

  return expected;
}

/**
 * Writes a signal file (BRP, PLD, SAD, or STR) from physical values, one array per label.
 * Rounds each value to the signal's step and clamps it to the digital range. Writes `NaN` as -1,
 * the machine's marker for missing data. Throws an `EdfWriteError` for values that the file can't
 * store, such as `NaN` in a signal whose digital range includes -1.
 */
export function writeSignals<F extends EdfSignalFileType>(
  file: F,
  header: PerFileHeader,
  values: EdfSamples<DataLabel<F>>,
): Uint8Array {
  const signals = getDataSignals(file);

  const records = countRecords(file, values);
  const digital = signals.map((signal) => digitize(signal, values[signal.label]));
  const headerBytes = writeHeader(file, header, records);
  const bytes = new Uint8Array(headerBytes.length + records * getRecordBytes(file));
  // Int16Array writes the host's byte order. EDF is little-endian, as are the hosts that airway
  // runs on. The header's length is a multiple of 256, so the data starts on a 2-byte boundary.
  const samples = new Int16Array(bytes.buffer, headerBytes.length);
  const stride = getRecordBytes(file) / 2;

  bytes.set(headerBytes);

  // Each record holds every signal's next run of samples in header order. The trailing Crc16 is
  // left at 0 for signRecords to fill.
  for (let record = 0; record < records; record += 1) {
    let offset = record * stride;

    for (const [i, { samplesPerRecord: per }] of signals.entries()) {
      samples.set(digital[i]?.subarray(record * per, (record + 1) * per) ?? [], offset);
      offset += per;
    }
  }

  return signRecords(bytes, headerBytes.length, getRecordBytes(file));
}

/**
 * Writes an EDF+D annotation file (EVE or CSL), one annotation per data record, as the machine
 * does. Each record starts with the timekeeping entry that EDF+ requires. The annotation follows,
 * padded with zeros, and the checksum ends the record. Throws an `EdfWriteError` for values that
 * the file can't store, such as a negative onset.
 */
export function writeAnnotations(
  file: EdfAnnotationFileType,
  header: PerFileHeader,
  annotations: readonly EdfAnnotation[],
): Uint8Array {
  const [annotationSignal] = file.signals;
  const capacity = 2 * (annotationSignal?.samplesPerRecord ?? 0);
  const records: Uint8Array[] = [];

  for (const annotation of annotations) {
    if (annotation.onset < 0) {
      throw new EdfWriteError({ kind: "negative_onset", annotation });
    }

    const text = `+0\x14\x14\0+${annotation.onset.toString()}\x15${annotation.duration.toString()}\x14${annotation.label}\x14\0`;
    const encoded = encoder.encode(text);

    if (encoded.length > capacity) {
      throw new EdfWriteError({ kind: "annotation_too_long", annotation });
    }

    records.push(encoded);
  }

  const headerBytes = writeHeader(file, header, records.length);
  const size = getRecordBytes(file);
  const bytes = new Uint8Array(headerBytes.length + records.length * size);

  bytes.set(headerBytes);
  records.forEach((record, i) => {
    bytes.set(record, headerBytes.length + i * size);
  });

  return signRecords(bytes, headerBytes.length, size);
}
