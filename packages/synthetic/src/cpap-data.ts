import { crc32 } from "node:zlib";
import { DEVICE, buildNightFiles, buildStrFile, type NightFile } from "./files.ts";
import type { SyntheticNight } from "./model.ts";

/**
 * Describes a file in the CPAP data folder. `path` starts at the folder's root, and `bytes` is
 * the file's contents.
 */
export type CpapFile = { path: string; bytes: Uint8Array };

// An SD card's Identification.tgt lists these keys in this order. Ingest reads only #SRN and #PNA,
// so the other values are placeholders.
const IDENTIFICATION: readonly (readonly [string, string])[] = [
  ["IMF", "0001"],
  ["VIR", "0000"],
  ["RIR", "0000"],
  ["PVR", "0000"],
  ["PVD", "0000"],
  ["CID", "0000"],
  ["RID", "0000"],
  ["VID", "0000"],
  ["SRN", DEVICE.serial],
  ["SID", "0000"],
  ["PNA", DEVICE.model],
  ["PCD", "0000"],
  ["PCB", "0000"],
  ["MID", "0000"],
  ["FGT", "0000"],
  ["BID", "0000"],
];

const encoder = new TextEncoder();

const encodeLittleEndian = (...values: number[]): Uint8Array => {
  const bytes = new Uint8Array(4 * values.length);
  const view = new DataView(bytes.buffer);

  values.forEach((value, i) => {
    view.setUint32(4 * i, value, true);
  });

  return bytes;
};

const formatCompact = (date: Temporal.PlainDate): string => date.toString().replaceAll("-", "");

// Names a file after its start on the device clock and its kind, as in 20300107_213412_BRP.
const formatFileName = ({ kind, start }: NightFile): string =>
  `${formatCompact(start.toPlainDate())}_${start.toPlainTime().toString().replaceAll(":", "").slice(0, 6)}_${kind.toUpperCase()}`;

/**
 * Extends `NightFile` with the file's DATALOG path. `path` starts at the folder's root and leaves
 * off the .edf extension.
 */
export type DatalogFile = NightFile & { path: string };

/**
 * Returns a night's EDF files in the order that `buildNightFiles` returns them, and adds each
 * file's DATALOG path.
 */
export function buildDatalogFiles(night: SyntheticNight, zone: string): DatalogFile[] {
  return buildNightFiles(night, zone).map((file) => ({
    ...file,
    path: `DATALOG/${formatCompact(night.night)}/${formatFileName(file)}`,
  }));
}

/**
 * Returns every file in the folder: Identification.tgt and its .crc, STR.edf, and each night file
 * with its .crc.
 */
export function buildFolderFiles(str: Uint8Array, datalog: readonly DatalogFile[]): CpapFile[] {
  // Each line starts with CRLF and ends with LF, as on the card.
  const identification = encoder.encode(
    IDENTIFICATION.map(([key, value]) => `\r\n#${key} ${value}\n`).join(""),
  );

  return [
    { path: "Identification.tgt", bytes: identification },
    // Identification.crc is the CRC-32 of all of Identification.tgt.
    { path: "Identification.crc", bytes: encodeLittleEndian(crc32(identification)) },
    { path: "STR.edf", bytes: str },
    ...datalog.flatMap(({ path, bytes }): CpapFile[] => [
      { path: `${path}.edf`, bytes },
      // A night file's .crc has two CRC-32s. The first is of the 256-byte fixed header, and the
      // second is of the rest of the file.
      {
        path: `${path}.crc`,
        bytes: encodeLittleEndian(crc32(bytes.subarray(0, 256)), crc32(bytes.subarray(256))),
      },
    ]),
  ];
}

/**
 * Builds the whole CPAP data folder for `nights`, laid out as on an SD card: Identification.tgt and
 * its .crc, STR.edf, and a DATALOG folder per night that holds the night's EDF files and their
 * .crc files. `buildCpapData` creates a DATALOG folder only for nights that have segments. Throws
 * an error for an empty list of nights.
 */
export function buildCpapData(nights: readonly SyntheticNight[], zone: string): CpapFile[] {
  return buildFolderFiles(
    buildStrFile(nights, zone),
    nights.flatMap((night) => buildDatalogFiles(night, zone)),
  );
}
