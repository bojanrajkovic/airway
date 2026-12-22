import pMap from "p-map";
import { FileKind } from "@airway/contract/derived/values";
import type { FileRow } from "@airway/derived/rows";
import { EdfFormatError, recordBytes, type EdfFileHeaders } from "@airway/edf/header";
import {
  ATTR_AIRWAY_FILES_READY,
  ATTR_AIRWAY_FILES_REJECTED,
  ATTR_AIRWAY_FILES_UNCHANGED,
  ATTR_AIRWAY_FILES_WAITING,
  ATTR_AIRWAY_FILE_PATH,
} from "../../attributes.ts";
import type { Logger } from "../../logger.ts";
import { ReadFailed, type CpapFolder } from "../../cpap-folder.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import type { EdfFiles } from "./edf.ts";
import { checkReadiness, type HeaderRead, type RejectReason, type SeenFile } from "./readiness.ts";
import type { Scan, ScannedFile } from "./scan.ts";

/** Identifies one version of an imported file. A new size or hash makes a new version. */
export type FileVersion = Pick<FileRow, "path" | "size" | "sha256">;

/** Describes a file that's ready to import, with its hash. `edf` is the header of an EDF file. */
export type ReadyFile = ScannedFile & FileVersion & { edf: EdfFileHeaders | null };

export type RejectedFile = ScannedFile & { reason: RejectReason };

/** The path, size, ctime, and hash of a file as ingest imported it, read from its `files` row. */
export type ImportedFile = FileVersion & Pick<FileRow, "ctime">;

/**
 * Describes a file in a night where every file matches its `files` row. Ingest hasn't read its
 * header, so the planner can't build a task from it.
 */
export type UnchangedFile = ScannedFile & FileVersion;

/** Groups the scanned files by readiness. */
export type FileStates = {
  ready: ReadyFile[];
  waiting: ScannedFile[];
  rejected: RejectedFile[];
  unchanged: UnchangedFile[];
};

type Checked =
  | { state: "ready"; file: ReadyFile }
  | { state: "unchanged"; file: UnchangedFile }
  | { state: "waiting"; file: ScannedFile }
  | { state: "rejected"; file: RejectedFile };

// A full rebuild reads every header and hashes every file. Checking 16 files at a time keeps the
// open file count far below the process limit.
const CONCURRENT_FILES = 16;

/** Checks which scanned files are ready to import. It reads headers through `EdfFiles` and hashes the ready files. */
export class FileVersions {
  private readonly log: Logger;

  constructor(
    private readonly folder: Pick<CpapFolder, "read">,
    private readonly edf: Pick<EdfFiles, "readHeader">,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "FileVersions" });
  }

  /**
   * Updates `seen` from this poll's scan and sorts the scanned files by readiness.
   *
   * - A file's header is read only when its size or ctime changed.
   * - A ready file is hashed once per version.
   * - A rejected file is logged once per version.
   * - Paths missing from the scan are removed from `seen`.
   *
   * `imported` lists the `files` rows. When this process sees a file for the first time and the
   * file's size and ctime match its row, `check` reuses the row's hash and skips the 2-minute
   * wait. When every file in a night matches, `check` lists the night's files in `unchanged`
   * and skips their header reads. The planner plans only nights with a new file, so it never reads
   * those headers. After a restart, a poll of an unchanged folder reads only the headers of STR.edf
   * and of nights that have a file without a row.
   *
   * `since(file)` returns the time at which a new size and ctime count as first seen. For a poll, the
   * importer passes a function that returns the poll's start time, so a file waits 2 minutes. For a
   * rebuild, it passes `lastChanged`, so a file that last changed more than 2 minutes ago is ready on
   * the first check.
   */
  @Traced()
  async check(
    seen: Map<string, SeenFile>,
    scan: Scan,
    inputs: {
      now: Temporal.Instant;
      since: (file: ScannedFile) => Temporal.Instant;
      imported: readonly ImportedFile[];
    },
  ): Promise<FileStates> {
    const span = currentSpan();

    const states = await this.sort(seen, scan, inputs);

    span.setAttributes({
      [ATTR_AIRWAY_FILES_READY]: states.ready.length,
      [ATTR_AIRWAY_FILES_UNCHANGED]: states.unchanged.length,
      [ATTR_AIRWAY_FILES_WAITING]: states.waiting.length,
      [ATTR_AIRWAY_FILES_REJECTED]: states.rejected.length,
    });

    return states;
  }

  private async sort(
    seen: Map<string, SeenFile>,
    scan: Scan,
    {
      now,
      since,
      imported,
    }: {
      now: Temporal.Instant;
      since: (file: ScannedFile) => Temporal.Instant;
      imported: readonly ImportedFile[];
    },
  ): Promise<FileStates> {
    const states: FileStates = { ready: [], waiting: [], rejected: [], unchanged: [] };
    const scanned = new Set(scan.files.map(({ path }) => path));

    for (const path of seen.keys()) {
      if (!scanned.has(path)) {
        seen.delete(path);
      }
    }

    const rows = new Map(imported.map((row) => [row.path, row]));
    rememberImported(seen, scan, rows);

    const unchanged = unchangedNights(seen, scan, rows);

    const check = async (file: ScannedFile): Promise<Checked> => {
      const previous = seen.get(file.path);

      if (previous?.sha256 != null && file.night !== null && unchanged.has(file.night.toString())) {
        return { state: "unchanged", file: { ...file, sha256: previous.sha256 } };
      }

      const current = await this.update(previous, file, since);
      seen.set(file.path, current);

      const readiness = checkReadiness(previous, current, now);

      if (readiness.state === "waiting") {
        return { state: "waiting", file };
      }

      if (readiness.state === "rejected") {
        if (!current.rejectionLogged) {
          logRejection(this.log, file, readiness.reason, current.header);
          current.rejectionLogged = true;
        }

        return { state: "rejected", file: { ...file, reason: readiness.reason } };
      }

      // A file that can't be hashed is forgotten, so the next poll starts it over.
      const hashed = current.sha256 ?? (await this.hashOf(file));

      if (hashed === null) {
        seen.delete(file.path);

        return { state: "waiting", file };
      }

      current.sha256 = hashed;
      const edf = current.header.kind === "read" ? current.header.file : null;

      return { state: "ready", file: { ...file, sha256: hashed, edf } };
    };

    // `pMap` returns the results in scan order, whichever file finishes first.
    for (const checked of await pMap(scan.files, check, { concurrency: CONCURRENT_FILES })) {
      if (checked.state === "ready") {
        states.ready.push(checked.file);
      } else if (checked.state === "unchanged") {
        states.unchanged.push(checked.file);
      } else if (checked.state === "rejected") {
        states.rejected.push(checked.file);
      } else {
        states.waiting.push(checked.file);
      }
    }

    return states;
  }

  /**
   * Returns the previous entry when the file's size and ctime are unchanged, and a new entry
   * otherwise. When an I/O error stopped the header read, every poll reads the header again and
   * keeps the entry's `since`. When an unchanged entry has an unread header, `update` reads the
   * header and returns the entry with the same hash. A header that doesn't parse isn't read again
   * until the file changes, because the same bytes would fail the same way.
   */
  private async update(
    previous: SeenFile | undefined,
    file: ScannedFile,
    since: (file: ScannedFile) => Temporal.Instant,
  ): Promise<SeenFile> {
    const unchanged =
      previous !== undefined && previous.size === file.size && previous.ctime.equals(file.ctime)
        ? previous
        : undefined;
    const ioFailed =
      unchanged?.header.kind === "failed" && unchanged.header.error.kind === "read_failed";

    if (unchanged?.header.kind === "unread") {
      return { ...unchanged, header: await this.readHeaderOf(file) };
    }

    if (unchanged !== undefined && !ioFailed) {
      return unchanged;
    }

    return {
      size: file.size,
      ctime: file.ctime,
      since: unchanged?.since ?? since(file),
      header: await this.readHeaderOf(file),
      sha256: null,
      rejectionLogged: unchanged?.rejectionLogged ?? false,
    };
  }

  private async readHeaderOf(file: ScannedFile): Promise<HeaderRead> {
    if (file.kind === FileKind.Identification || file.kind === FileKind.Crc) {
      return { kind: "not_edf" };
    }

    try {
      return { kind: "read", file: await this.edf.readHeader(file.path) };
    } catch (error) {
      if (error instanceof ReadFailed) {
        this.log.warn({ path: file.path, err: error }, "header not read; retrying next poll");

        return { kind: "failed", error };
      }

      if (error instanceof EdfFormatError) {
        return { kind: "failed", error };
      }

      throw error;
    }
  }

  /** Returns the file's hash. When the read fails, logs the error and returns null. */
  private async hashOf(file: ScannedFile): Promise<string | null> {
    try {
      return await this.hash(file.path);
    } catch (error) {
      if (error instanceof ReadFailed) {
        this.log.warn({ err: error }, "file not hashed");

        return null;
      }

      throw error;
    }
  }

  /**
   * Reads a file from the CPAP data folder and returns its SHA-256 in hex.
   *
   * `crypto.subtle.digest` hashes on Node's thread pool, so the main thread stays free while a
   * rebuild hashes every file on the card.
   */
  @Traced()
  private async hash(path: string): Promise<string> {
    currentSpan().setAttribute(ATTR_AIRWAY_FILE_PATH, path);

    const bytes = await this.folder.read(path);

    return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  }
}

const sameVersion = (
  a: Pick<ScannedFile, "size" | "ctime">,
  b: Pick<ScannedFile, "size" | "ctime">,
): boolean =>
  // `files.ctime` has microsecond precision and the scan's ctime has nanosecond precision, so
  // ctimes less than a microsecond apart count as equal.
  a.size === b.size &&
  Temporal.Duration.compare(a.ctime.since(b.ctime).abs(), { microseconds: 1 }) < 0;

// A file that matches its `files` row was stable when ingest imported it, so its `since` is the
// epoch and it never waits.
const IMPORTED_SINCE = Temporal.Instant.fromEpochMilliseconds(0);

/**
 * Adds an entry to `seen` for each scanned file that is missing from `seen` and matches its `files`
 * row. The entry has the row's hash and an unread header.
 */
function rememberImported(
  seen: Map<string, SeenFile>,
  scan: Scan,
  rows: ReadonlyMap<string, ImportedFile>,
): void {
  for (const file of scan.files) {
    const row = rows.get(file.path);

    if (row !== undefined && !seen.has(file.path) && sameVersion(file, row)) {
      seen.set(file.path, {
        size: file.size,
        ctime: file.ctime,
        since: IMPORTED_SINCE,
        header: { kind: "unread" },
        sha256: row.sha256,
        rejectionLogged: false,
      });
    }
  }
}

/**
 * Returns the nights where every scanned file has an unread header and the same size and ctime as
 * both its `seen` entry and its `files` row. It checks the rows because a rebuild in another process
 * can remove a night's rows while `seen` still contains the night's files.
 */
function unchangedNights(
  seen: ReadonlyMap<string, SeenFile>,
  scan: Scan,
  rows: ReadonlyMap<string, ImportedFile>,
): Set<string> {
  const changed = new Set<string>();
  const nights = new Set<string>();

  for (const file of scan.files) {
    const night = file.night?.toString();
    const entry = seen.get(file.path);
    const row = rows.get(file.path);

    if (night !== undefined) {
      nights.add(night);

      if (
        entry?.header.kind !== "unread" ||
        !sameVersion(file, entry) ||
        row === undefined ||
        !sameVersion(file, row)
      ) {
        changed.add(night);
      }
    }
  }

  return nights.difference(changed);
}

function logRejection(
  logger: Logger,
  file: ScannedFile,
  reason: RejectReason,
  header: HeaderRead,
): void {
  const counts =
    header.kind === "read"
      ? {
          declaredRecords: header.file.header.declaredRecords,
          recordsOnDisk: Math.floor(
            (file.size - header.file.header.headerBytes) / recordBytes(header.file),
          ),
        }
      : {};
  const failure = header.kind === "failed" ? { err: header.error } : {};

  logger.warn({ path: file.path, reason, size: file.size, ...counts, ...failure }, "file rejected");
}
