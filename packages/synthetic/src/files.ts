import { toDeviceTime } from "@airway/contract/clock";
import { EVENT_LABELS } from "@airway/contract/derived/values";
import { AIRSENSE, getDataSignals, PLD_SAMPLE_SECONDS, type DataLabel } from "@airway/edf/airsense";
import { samplesFor, writeAnnotations, writeSignals, type PerFileHeader } from "@airway/edf/write";
import {
  isNightStrLabel,
  type EventFile,
  type FileDamage,
  type MachineEvent,
  type PldSeries,
  type Segment,
  type SyntheticNight,
} from "./model.ts";
import { APNEAS } from "./patients.ts";
import { renderBrp } from "./signals.ts";

/**
 * Describes one of a night's EDF files. `start` is the file's start time on the device's clock.
 * `segment` is the index of the segment that the file belongs to, and is null for an EVE or CSL
 * file.
 */
export type NightFile = {
  kind: "brp" | "pld" | "sad" | "eve" | "csl";
  start: Temporal.PlainDateTime;
  bytes: Uint8Array;
  segment: number | null;
};

/**
 * Returns the duration that the machine writes to EVE for `event`. The machine times only apneas,
 * so it writes 0 for a hypopnea or arousal.
 */
export const getWrittenDuration = (event: MachineEvent): number =>
  APNEAS.has(event.type) ? event.duration : 0;

const RECORDING_STARTS = { onset: 0, duration: 0, label: "Recording starts" };
/** PLD and SAD files start this long after their BRP file, as on the real machine. */
export const PLD_LAG_SECONDS = 1;
const EDF_PATIENT_FIELD = "X X X X";
/** Every synthetic file names this invented machine. */
export const DEVICE = { serial: "SYNTHETIC-0001", model: "AirSense_10_AutoSet" };

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

// The EDF+ recording field contains the word "Startdate", a date such as 07-JAN-2030, the hospital
// code, the technician, and the equipment. An X stands for an unknown value. After the equipment, the
// AirSense 10 writes its serial number (SRN), model ID (MID), and variant ID (VID).
const buildHeader = (start: Temporal.PlainDateTime): PerFileHeader => ({
  start,
  patient: EDF_PATIENT_FIELD,
  recording: `Startdate ${String(start.day).padStart(2, "0")}-${MONTHS[start.month - 1] ?? "X"}-${start.year.toString()} X X X SRN=${DEVICE.serial}  MID=36  VID=39`,
});

const createMissing = (length: number): Float64Array => new Float64Array(length).fill(Number.NaN);

/**
 * Returns a night's EDF files. The function writes BRP, PLD, and SAD files for each segment, and
 * an EVE file for each entry in `eventFiles`. It also writes a CSL file for an entry that sets
 * `withCsl`. Each start time is on the device clock. Like the machine, this function writes each
 * event's end as its EVE onset.
 */
export function buildNightFiles(night: SyntheticNight, zone: string): NightFile[] {
  const segmentFiles = night.segments.flatMap((segment, i): NightFile[] => {
    const start = toDeviceTime(segment.start, zone);
    const pldSadStart = start.add({ seconds: PLD_LAG_SECONDS });
    const { flow, pressure } = renderBrp(segment, night);
    const seconds = segment.start.until(segment.end).total("seconds");
    const brp = { "Flow.40ms": flow, "Press.40ms": pressure };
    const sad = { "Pulse.1s": createMissing(seconds), "SpO2.1s": createMissing(seconds) };

    return [
      {
        kind: "brp",
        start,
        bytes: applyDamage(writeSignals(AIRSENSE.brp, buildHeader(start), brp), segment.brp),
        segment: i,
      },
      ...splitPld(segment).map(({ series, offsetSeconds, damage }): NightFile => {
        const at = pldSadStart.add({ seconds: offsetSeconds });
        const bytes = writeSignals(AIRSENSE.pld, buildHeader(at), series);

        return { kind: "pld", start: at, bytes: applyDamage(bytes, damage), segment: i };
      }),
      {
        kind: "sad",
        start: pldSadStart,
        bytes: applyDamage(writeSignals(AIRSENSE.sad, buildHeader(pldSadStart), sad), segment.sad),
        segment: i,
      },
    ];
  });

  const annotationFiles = night.eventFiles.flatMap((file): NightFile[] => {
    const start = toDeviceTime(file.start, zone);
    const events = night.events
      .filter((event) => eventFileFor(night, event.at) === file)
      .map((event) => ({
        onset: getEventOnset(file, event),
        duration: getWrittenDuration(event),
        label: EVENT_LABELS[event.type],
      }));
    const eve = writeAnnotations(AIRSENSE.eve, buildHeader(start), [RECORDING_STARTS, ...events]);

    return [
      { kind: "eve", start, bytes: eve, segment: null },
      ...(file.withCsl
        ? [
            {
              kind: "csl" as const,
              start,
              bytes: writeAnnotations(AIRSENSE.csl, buildHeader(start), [RECORDING_STARTS]),
              segment: null,
            },
          ]
        : []),
    ];
  });

  return [...segmentFiles, ...annotationFiles];
}

/**
 * Returns the last EVE file that starts at or before an event. `buildNightFiles` writes the event
 * to that file.
 */
export const eventFileFor = (night: SyntheticNight, at: Temporal.Instant): EventFile | undefined =>
  night.eventFiles.findLast((file) => Temporal.Instant.compare(file.start, at) <= 0) ??
  night.eventFiles[0];

/**
 * Returns an event's EVE onset, which is the number of whole seconds from the start of its EVE
 * file to the event's end.
 */
export const getEventOnset = (file: EventFile, event: MachineEvent): number =>
  Math.round(file.start.until(event.at).total("seconds") + event.duration);

type PldPart = {
  series: PldSeries;
  offsetSeconds: number;
  damage: FileDamage;
};

const PLD_RECORD_SAMPLES = AIRSENSE.pld.header.recordSeconds / PLD_SAMPLE_SECONDS;

// Returns one entry per PLD file, depending on `pldFiles.files`:
// - `none`: no entries
// - `one`: the whole series
// - `split`: the series split in two at record `atRecord`
function splitPld({ pldSeries, pldFiles }: Segment): PldPart[] {
  if (pldFiles.files === "none") {
    return [];
  }

  if (pldFiles.files === "one") {
    return [{ series: pldSeries, offsetSeconds: 0, damage: pldFiles.damage }];
  }

  const at = pldFiles.atRecord * PLD_RECORD_SAMPLES;
  const slicePart = (from: number, to?: number): PldSeries =>
    samplesFor(AIRSENSE.pld, ({ label }) => pldSeries[label].subarray(from, to));

  return [
    { series: slicePart(0, at), offsetSeconds: 0, damage: "none" },
    { series: slicePart(at), offsetSeconds: at * PLD_SAMPLE_SECONDS, damage: "none" },
  ];
}

const HEADER_BYTES_FIELD = { at: 184, width: 8 };
const RECORDS_FIELD = { at: 236, width: 8 };
const ascii = new TextDecoder();

const readField = (bytes: Uint8Array, { at, width }: typeof RECORDS_FIELD): number =>
  Number(ascii.decode(bytes.subarray(at, at + width)));

// Returns a copy of the file with `count` as the record count in its header.
function withCount(bytes: Uint8Array, count: number): Uint8Array {
  const copy = bytes.slice();

  copy.set(
    new TextEncoder().encode(count.toString().padEnd(RECORDS_FIELD.width)),
    RECORDS_FIELD.at,
  );

  return copy;
}

// Returns `bytes` damaged in the way that `damage` names. The damage leaves each record's Crc16
// unchanged.
function applyDamage(bytes: Uint8Array, damage: FileDamage): Uint8Array {
  const headerBytes = readField(bytes, HEADER_BYTES_FIELD);
  const records = readField(bytes, RECORDS_FIELD);
  const recordSize = (bytes.length - headerBytes) / Math.max(1, records);

  switch (damage) {
    case "none":
      return bytes;
    case "empty":
      return withCount(bytes.slice(0, headerBytes), -1);
    case "unknown_length":
      return withCount(bytes, -1);
    case "undercounted":
      return withCount(bytes, records - 1);
    case "truncated":
      // Keeps half the file's records, then 7 bytes of the next record.
      return bytes.slice(0, headerBytes + Math.floor(records / 2) * recordSize + 7);
  }
}

const SLOTS = 10;
const EPOCH = Temporal.PlainDate.from("1970-01-01");

/**
 * Lists a night's MaskOn and MaskOff values as STR.edf stores them, in whole minutes since noon
 * on the device clock.
 */
type MaskSlots = { maskOn: number[]; maskOff: number[] };

/**
 * Returns the night's first 10 mask-on periods as STR.edf records them. STR.edf puts a mask-on
 * before the night's noon in the previous day's record, so this function writes NaN for that
 * mask-on.
 */
export function getMaskSlots(night: SyntheticNight, zone: string): MaskSlots {
  const noon = night.night.toPlainDateTime("12:00");
  const toMinutes = (at: Temporal.Instant): number =>
    Math.floor(noon.until(toDeviceTime(at, zone)).total("minutes"));
  const periods = night.periods.slice(0, SLOTS);

  return {
    maskOn: periods.map(({ on }) => (toMinutes(on) < 0 ? Number.NaN : toMinutes(on))),
    maskOff: periods.map(({ off }) => toMinutes(off)),
  };
}

/**
 * Returns STR.edf with one record for every day from the earliest night to the latest. The nights can
 * come in any order. A day without a night is unused, and every value except its Date is -1. MaskOn and MaskOff are
 * minutes since noon on the device's clock, for up to 10 periods; unused slots are -1. Throws an error
 * for an empty list of nights.
 */
export function buildStrFile(nights: readonly SyntheticNight[], zone: string): Uint8Array {
  const sorted = [...nights].sort((a, b) => Temporal.PlainDate.compare(a.night, b.night));
  const [first] = sorted;
  const last = sorted.at(-1);

  if (first === undefined || last === undefined) {
    throw new Error("STR.edf needs at least one night");
  }

  const days = first.night.until(last.night).days + 1;
  const byDate = new Map(nights.map((night) => [night.night.toString(), night]));
  const values = samplesFor(AIRSENSE.str, (signal) =>
    createMissing(days * signal.samplesPerRecord),
  );
  const put = (label: DataLabel<typeof AIRSENSE.str>, index: number, value: number): void => {
    values[label].set([value], index);
  };

  for (let day = 0; day < days; day += 1) {
    const date = first.night.add({ days: day });
    const night = byDate.get(date.toString());

    put("Date", day, EPOCH.until(date).days);

    if (night === undefined) {
      continue;
    }

    const slots = getMaskSlots(night, zone);

    slots.maskOn.forEach((minutes, slot) => {
      put("MaskOn", day * SLOTS + slot, minutes);
    });
    slots.maskOff.forEach((minutes, slot) => {
      put("MaskOff", day * SLOTS + slot, minutes);
    });
    for (const { label } of getDataSignals(AIRSENSE.str)) {
      if (isNightStrLabel(label)) {
        put(label, day, night.str[label]);
      }
    }
  }

  return writeSignals(AIRSENSE.str, buildHeader(first.night.toPlainDateTime("12:00")), values);
}
