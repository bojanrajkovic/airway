import { pMapIterable } from "p-map";
import { FileKind } from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import { getNightFileType, NightFileType } from "@airway/edf/airsense";
import { ATTR_AIRWAY_FILES, ATTR_AIRWAY_SKIPPED } from "../../attributes.ts";
import type { CpapFolder } from "../../cpap-folder.ts";
import { settleAll } from "../../promises.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";

/**
 * Describes a file that ingest reads. `size`, `ctime`, and `mtime` come from one stat call. `path`
 * is relative to the CPAP data folder.
 */
export type ScannedFile = {
  path: string;
  kind: FileKind;
  /**
   * `night` is the date of the file's DATALOG folder. It's null for STR.edf and
   * Identification.tgt.
   */
  night: Temporal.PlainDate | null;
  size: number;
  ctime: Temporal.Instant;
  /**
   * Records when the file's data last changed. A copy that preserves file times sets it to the
   * original's mtime, so it can be earlier than `ctime`.
   */
  mtime: Temporal.Instant;
};

export enum SkipReason {
  Sad = "sad",
  Csl = "csl",
  Crc = "crc",
  Other = "other",
  Folder = "folder",
}

/** Lists the files that a scan found, and counts the entries that it skipped for each reason. */
export type Scan = {
  files: ScannedFile[];
  skipped: Record<SkipReason, number>;
};

// Ingest imports BRP, PLD, and EVE files and skips SAD and CSL files.
const IMPORTED_NIGHT_FILES: Partial<Record<NightFileType, ScannedFile["kind"]>> = {
  [NightFileType.Brp]: FileKind.Brp,
  [NightFileType.Pld]: FileKind.Pld,
  [NightFileType.Eve]: FileKind.Eve,
};
const SKIPPED_NIGHT_FILES: Partial<Record<NightFileType, SkipReason>> = {
  [NightFileType.Sad]: SkipReason.Sad,
  [NightFileType.Csl]: SkipReason.Csl,
};

/**
 * Reads the kind of a night file from its name, for the files that the scan lists. The scan also
 * lists the .crc file of each file that ingest imports, so that import can verify the checksum.
 * Returns undefined for any other name.
 */
export function getNightFileKind(name: string): ScannedFile["kind"] | undefined {
  const file = getNightFileType(name);
  const kind = file === undefined ? undefined : IMPORTED_NIGHT_FILES[file.type];

  return kind !== undefined && file?.crc === true ? FileKind.Crc : kind;
}

// Returns the reason that the scan skips a night file, or undefined for any other name.
function getSkipReason(name: string): SkipReason | undefined {
  const file = getNightFileType(name);
  const reason = file === undefined ? undefined : SKIPPED_NIGHT_FILES[file.type];

  return reason !== undefined && file?.crc === true ? SkipReason.Crc : reason;
}

/** Maps the name of each file that the scan lists at the root of the CPAP data folder to its kind. */
export const ROOT_FILES: Readonly<Record<string, ScannedFile["kind"]>> = {
  "STR.edf": FileKind.Str,
  "Identification.tgt": FileKind.Identification,
  "Identification.crc": FileKind.Crc,
};

/** Parses a DATALOG folder name as a night. Returns null when the name isn't a YYYYMMDD date. */
function nightOf(name: string): Temporal.PlainDate | null {
  if (!/^\d{8}$/v.test(name)) {
    return null;
  }

  try {
    return Temporal.PlainDate.from(name);
  } catch {
    return null;
  }
}

/** Scans the CPAP data folder for the files that ingest reads. */
export class FolderScanner {
  constructor(private readonly folder: CpapFolder) {}

  /**
   * Lists the files that ingest reads in the CPAP data folder, each with its .crc file:
   *
   * - STR.edf
   * - Identification.tgt
   * - the BRP, PLD, and EVE files in each DATALOG/YYYYMMDD folder
   *
   * The scan reads only each file's size, ctime, and mtime, with one stat call per file. It treats
   * a missing DATALOG folder as empty. Any read error fails the scan, and the next poll tries again.
   *
   * The scan skips and counts these entries:
   *
   * - SAD and CSL files and their .crc files
   * - DATALOG folders whose names aren't dates
   * - every other entry
   */
  @Traced()
  async scan(): Promise<Scan> {
    const span = getCurrentSpan();
    const scan = await walk(this.folder);

    span.setAttribute(ATTR_AIRWAY_FILES, scan.files.length);
    for (const reason of valuesOf(SkipReason)) {
      span.setAttribute(ATTR_AIRWAY_SKIPPED(reason), scan.skipped[reason]);
    }

    return scan;
  }
}

// One `stat` call per file makes the scan the slowest step of an idle poll, so the scan reads 16
// night folders at a time.
const CONCURRENT_FOLDERS = 16;

type Skipped = Scan["skipped"];

const createSkipCounts = (): Skipped => ({
  [SkipReason.Sad]: 0,
  [SkipReason.Csl]: 0,
  [SkipReason.Crc]: 0,
  [SkipReason.Other]: 0,
  [SkipReason.Folder]: 0,
});

/** Joins `scans` into one, with their files in order and their skip counts added up. */
function joinScans(scans: readonly Scan[]): Scan {
  const skipped = createSkipCounts();

  for (const scan of scans) {
    for (const reason of valuesOf(SkipReason)) {
      skipped[reason] += scan.skipped[reason];
    }
  }

  return { files: scans.flatMap(({ files }) => files), skipped };
}

async function statFile(
  cpapFolder: CpapFolder,
  path: string,
  kind: ScannedFile["kind"],
  night: Temporal.PlainDate | null,
): Promise<ScannedFile> {
  const stats = await cpapFolder.stat(path);

  return {
    path,
    kind,
    night,
    size: Number(stats.size),
    ctime: Temporal.Instant.fromEpochNanoseconds(stats.ctimeNs),
    mtime: Temporal.Instant.fromEpochNanoseconds(stats.mtimeNs),
  };
}

/** Scans one night's DATALOG folder. Returns its files in the order that `readdir` lists them. */
async function walkNight(
  cpapFolder: CpapFolder,
  path: string,
  night: Temporal.PlainDate,
): Promise<Scan> {
  const skipped = createSkipCounts();
  const files: Promise<ScannedFile>[] = [];

  for (const entry of await cpapFolder.list(path)) {
    const name = entry.isFile() ? entry.name : "";
    const kind = getNightFileKind(name);

    if (kind === undefined) {
      skipped[getSkipReason(name) ?? SkipReason.Other]++;
    } else {
      files.push(statFile(cpapFolder, `${path}/${entry.name}`, kind, night));
    }
  }

  return { files: await settleAll(files), skipped };
}

type NightFolder = { path: string; night: Temporal.PlainDate };

/**
 * Scans DATALOG's night folders in order, and stops at the first folder that it can't read.
 * Counts the entries that aren't night folders.
 */
async function walkNights(cpapFolder: CpapFolder): Promise<Scan> {
  const entries = await cpapFolder.list("DATALOG");
  const skipped = createSkipCounts();
  const nights = entries.flatMap((entry): NightFolder[] => {
    const night = entry.isDirectory() ? nightOf(entry.name) : null;

    if (night === null) {
      skipped[SkipReason.Folder]++;

      return [];
    }

    return [{ path: `DATALOG/${entry.name}`, night }];
  });

  const scans: Scan[] = [];

  for await (const scan of pMapIterable(
    nights,
    async ({ path, night }) => await walkNight(cpapFolder, path, night),
    { concurrency: CONCURRENT_FOLDERS },
  )) {
    scans.push(scan);
  }

  return joinScans([{ files: [], skipped }, ...scans]);
}

async function walk(cpapFolder: CpapFolder): Promise<Scan> {
  const skipped = createSkipCounts();
  const files: Promise<ScannedFile>[] = [];
  let hasDatalog = false;

  for (const entry of await cpapFolder.list(".")) {
    const kind = entry.isFile() ? ROOT_FILES[entry.name] : undefined;

    if (kind !== undefined) {
      files.push(statFile(cpapFolder, entry.name, kind, null));
    } else if (entry.name === "DATALOG" && entry.isDirectory()) {
      hasDatalog = true;
    } else {
      skipped[SkipReason.Other]++;
    }
  }

  const root: Scan = { files: await settleAll(files), skipped };

  // The scan treats a missing DATALOG folder as empty.
  return hasDatalog ? joinScans([root, await walkNights(cpapFolder)]) : root;
}
