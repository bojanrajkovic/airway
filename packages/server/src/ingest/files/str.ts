import { STR_NIGHT_COLUMNS, STR_SETTINGS } from "@airway/contract/registry/signals";
import { getDecimalsForStep, round } from "@airway/contract/registry/units";
import type { StrDay } from "@airway/derived/str";
import { AIRSENSE, getStep, type DataLabel } from "@airway/edf/airsense";
import { readEdf } from "@airway/edf/file";
import { EdfFormatError, getRecordBytes, readHeader } from "@airway/edf/header";
import { parseFile } from "./edf.ts";

/** Reports a record whose Date signal differs from the header's start date plus the record index. `date` is null when the machine wrote -1 as the Date. */
type StrWarning = {
  kind: "date_mismatch";
  record: number;
  expected: Temporal.PlainDate;
  date: Temporal.PlainDate | null;
};

/**
 * `readStr` returns STR.edf's days, oldest first, and a warning for each record whose Date signal
 * differs from the record's expected date. `badRecords` lists the records whose Crc16 doesn't
 * match.
 */
export type StrFile = { days: StrDay[]; warnings: StrWarning[]; badRecords: number[] };

type StrLabel = DataLabel<typeof AIRSENSE.str>;

/** Returns the machine's serial number from the recording field, which contains `SRN=<serial>`. */
function parseSerial(recording: string): string {
  const prefix = "SRN=";
  const serial = recording
    .split(" ")
    .find((field) => field.startsWith(prefix))
    ?.slice(prefix.length);

  if (serial === undefined || serial === "") {
    throw new EdfFormatError({ kind: "bad_field", field: "recording", value: recording });
  }

  return serial;
}

const EPOCH = Temporal.PlainDate.from("1970-01-01");

/**
 * Reads STR.edf's records, one per day. A day's date is the header's start date plus the day's
 * record index. `readStr` adds a warning when a record's Date signal differs from that date.
 * A day is unused when OnDuration is -1.
 * Values are physical, rounded to their signal's step, and null where the machine wrote -1.
 * Unused MaskOn and MaskOff slots stay NaN because `buildSessions` expects NaN there.
 *
 * Throws an `EdfFormatError` with the path `STR.edf` when `bytes` isn't a valid STR.edf, or when its
 * header has no serial number.
 */
export function readStr(bytes: Uint8Array): StrFile {
  const file = parseFile("STR.edf", () => readEdf(bytes, AIRSENSE.str));
  const serial = parseFile("STR.edf", () => parseSerial(file.header.recording));
  const start = file.header.start.toPlainDate();
  const headers = new Map(file.signals.map((signal) => [signal.label, signal]));
  const values = file.samples;

  // Returns a signal's value in `record`, rounded to the step in that signal's header.
  const readValue = (label: StrLabel, record: number): number | null => {
    const value = values[label][record] ?? Number.NaN;
    const header = headers.get(label);

    return Number.isNaN(value) || header === undefined
      ? null
      : round(value, getDecimalsForStep(getStep(header)));
  };

  const readSlots = (label: StrLabel, record: number): number[] => {
    const per = headers.get(label)?.samplesPerRecord ?? 0;

    return [...values[label].subarray(record * per, (record + 1) * per)];
  };

  const records = Array.from({ length: file.records }, (_, record) => record);

  const days = records.map((record): StrDay => {
    const day = start.add({ days: record });

    if (readValue("OnDuration", record) === null) {
      return { day, serial, used: false };
    }

    return {
      day,
      serial,
      used: true,
      maskOn: readSlots("MaskOn", record),
      maskOff: readSlots("MaskOff", record),
      maskEvents: readValue("MaskEvents", record) ?? 0,
      signals: Object.fromEntries(
        STR_NIGHT_COLUMNS.map(([label, column]) => [column, readValue(label, record)]),
      ),
      settings: Object.fromEntries(
        STR_SETTINGS.map(([label, name]) => [name, readValue(label, record)]),
      ),
    };
  });

  const warnings = records.flatMap((record): StrWarning[] => {
    const expected = start.add({ days: record });
    const count = readValue("Date", record);
    const date = count === null ? null : EPOCH.add({ days: count });

    return date?.equals(expected) === true
      ? []
      : [{ kind: "date_mismatch", record, expected, date }];
  });

  return { days, warnings, badRecords: file.badRecords };
}

// The main header's record count is 8 bytes of space-padded text at this offset.
const RECORD_COUNT_OFFSET = 236;
const UNKNOWN_RECORD_COUNT = new TextEncoder().encode("-1".padEnd(8));

/** Holds STR.edf's header bytes, and the bytes of each data record in file order. */
type SplitStr = { header: Uint8Array; records: Uint8Array[] };

/**
 * Describes a saved data record. `day` is the day that the record covers, and `serial` identifies the
 * machine that wrote the record.
 */
type SavedRecord = { day: Temporal.PlainDate; serial: string; record: Uint8Array };

/**
 * Splits a valid STR.edf into its header and its data records, one per day. In the returned header,
 * the record count is -1, EDF's value for an unknown count. `readHeader` therefore accepts the
 * header in front of any number of records.
 */
export function splitStr(bytes: Uint8Array): SplitStr {
  const file = readHeader(bytes);
  const { headerBytes } = file.header;
  const recordBytes = getRecordBytes(file);
  const header = bytes.slice(0, headerBytes);

  header.set(UNKNOWN_RECORD_COUNT, RECORD_COUNT_OFFSET);

  return {
    header,
    records: Array.from({ length: (bytes.length - headerBytes) / recordBytes }, (_, i) =>
      bytes.subarray(headerBytes + i * recordBytes, headerBytes + (i + 1) * recordBytes),
    ),
  };
}

/**
 * Decodes records that `splitStr` returned. `header` must have the same signal headers as the file
 * that the records came from. The records can be for nonconsecutive days and from several machines,
 * so the caller passes the `day` and `serial` of each record.
 */
export function decodeRecords(header: Uint8Array, records: readonly SavedRecord[]): StrDay[] {
  const { days } = readStr(Buffer.concat([header, ...records.map(({ record }) => record)]));

  // `readStr` computes each record's date from its position and reads the serial number from
  // `header`. A saved record can have a different date and serial number.
  return records.flatMap(({ day, serial }, i): StrDay[] => {
    const decoded = days[i];

    return decoded === undefined ? [] : [{ ...decoded, day, serial }];
  });
}

// Ranks an unused day below every used day.
const rankUsage = (day: StrDay): number => (day.used ? (day.signals["usage"] ?? 0) : -1);

/**
 * Returns one record for each day, oldest first. When several machines have a record for the same
 * day, the function returns the record with the most usage.
 */
export function pickDays(days: readonly StrDay[]): StrDay[] {
  return [...Map.groupBy(days, ({ day }) => day.toString()).values()]
    .flatMap((records) => records.toSorted((a, b) => rankUsage(b) - rankUsage(a)).slice(0, 1))
    .toSorted((a, b) => Temporal.PlainDate.compare(a.day, b.day));
}
