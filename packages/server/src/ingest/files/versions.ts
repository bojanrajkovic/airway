import { FileKind } from "@airway/contract/derived/values";
import type { FileRow } from "@airway/derived/rows";
import { getRecordBytes, type EdfFileHeaders } from "@airway/edf/header";
import {
  ATTR_AIRWAY_FILES_READY,
  ATTR_AIRWAY_FILES_REJECTED,
  ATTR_AIRWAY_FILES_UNCHANGED,
  ATTR_AIRWAY_FILES_WAITING,
} from "../../attributes.ts";
import type { Logger } from "../../logger.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";
import type { FileInspection, FileRequest } from "./inspect.ts";
import {
  checkReadiness,
  isStable,
  type HeaderRead,
  type RejectReason,
  type SeenFile,
} from "./readiness.ts";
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
type UnchangedFile = ScannedFile & FileVersion;

/** Groups the scanned files by readiness. */
export type FileStates = {
  ready: ReadyFile[];
  waiting: ScannedFile[];
  rejected: RejectedFile[];
  unchanged: UnchangedFile[];
};

/** Inspects files on the ingest workers and returns the results in the order of `requests`. */
type InspectFiles = (requests: readonly FileRequest[]) => Promise<FileInspection[]>;

/**
 * Describes one scanned file while `check` runs. `entry` is the file's `seen` entry for this check.
 * `need` is the part of the file that a worker must read before `check` can sort the file. It's
 * null when `check` already has everything it needs.
 */
type Pending = {
  file: ScannedFile;
  previous: SeenFile | undefined;
  entry: SeenFile;
  need: FileRequest["need"] | null;
};

/**
 * Checks which scanned files are ready to import. The ingest workers read the headers and hash the
 * files.
 */
export class FileVersions {
  private readonly log: Logger;

  constructor(
    private readonly workers: { inspect: InspectFiles },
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
   * When a file is new, or its size or ctime has changed, `check` calls `getFirstSeen(file)` and
   * stores the result as the time it first saw that version of the file. For a poll, the importer
   * passes a function that returns the poll's start time, so a file waits 2 minutes. For a rebuild,
   * it passes `getLastChanged`, so a file that last changed more than 2 minutes ago is ready on the
   * first check.
   */
  @Traced()
  async check(
    seen: Map<string, SeenFile>,
    scan: Scan,
    inputs: {
      now: Temporal.Instant;
      getFirstSeen: (file: ScannedFile) => Temporal.Instant;
      imported: readonly ImportedFile[];
    },
  ): Promise<FileStates> {
    const span = getCurrentSpan();

    const states = await this.sortByReadiness(seen, scan, inputs);

    span.setAttributes({
      [ATTR_AIRWAY_FILES_READY]: states.ready.length,
      [ATTR_AIRWAY_FILES_UNCHANGED]: states.unchanged.length,
      [ATTR_AIRWAY_FILES_WAITING]: states.waiting.length,
      [ATTR_AIRWAY_FILES_REJECTED]: states.rejected.length,
    });

    return states;
  }

  /**
   * Sorts the scanned files into the lists of `FileStates`, and updates `seen` to match the scan.
   */
  private async sortByReadiness(
    seen: Map<string, SeenFile>,
    scan: Scan,
    {
      now,
      getFirstSeen,
      imported,
    }: {
      now: Temporal.Instant;
      getFirstSeen: (file: ScannedFile) => Temporal.Instant;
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

    const unchanged = findUnchangedNights(seen, scan, rows);

    const pending: Pending[] = [];

    for (const file of scan.files) {
      const previous = seen.get(file.path);

      if (previous?.sha256 != null && file.night !== null && unchanged.has(file.night.toString())) {
        states.unchanged.push({ ...file, sha256: previous.sha256 });
      } else {
        pending.push(prepare(file, previous, { now, getFirstSeen }));
      }
    }

    const inspected = await this.inspect(pending);

    for (const item of pending) {
      this.sortFile(states, seen, item, inspected.get(item.file.path), now);
    }

    return states;
  }

  // Sends each file with a non-null `need` to the ingest workers. Returns a map from path to
  // result.
  private async inspect(pending: readonly Pending[]): Promise<Map<string, FileInspection>> {
    const requests = pending.flatMap(({ file: { path }, need }) =>
      need === null ? [] : [{ path, need }],
    );

    if (requests.length === 0) {
      return new Map();
    }

    const results = await this.workers.inspect(requests);

    return new Map(
      requests.map(({ path }, i) => {
        const result = results[i];

        if (result === undefined) {
          throw new Error(`the ingest workers returned no result for ${path}`);
        }

        return [path, result];
      }),
    );
  }

  /**
   * Adds the file to its list in `states` and stores its entry in `seen`. When a worker couldn't
   * hash a ready file, removes the file from `seen`, so the next poll treats it as a new file.
   * Logs a rejected file once per version.
   */
  private sortFile(
    states: FileStates,
    seen: Map<string, SeenFile>,
    { file, previous, entry, need }: Pending,
    result: FileInspection | undefined,
    now: Temporal.Instant,
  ): void {
    const current = need === "header" || need === "both" ? withHeader(entry, result) : entry;
    seen.set(file.path, current);

    const readiness = checkReadiness(previous, current, now);

    if (readiness.state === "waiting") {
      states.waiting.push(file);

      return;
    }

    if (readiness.state === "rejected") {
      if (!current.rejectionLogged) {
        logRejection(this.log, file, readiness.reason, current.header);
        current.rejectionLogged = true;
      }

      states.rejected.push({ ...file, reason: readiness.reason });

      return;
    }

    const sha256 = current.sha256 ?? (result?.kind === "inspected" ? result.sha256 : null);

    if (sha256 === null) {
      seen.delete(file.path);
      states.waiting.push(file);

      return;
    }

    current.sha256 = sha256;
    const edf = current.header.kind === "read" ? current.header.file : null;
    states.ready.push({ ...file, sha256, edf });
  }
}

const isEdf = ({ kind }: ScannedFile): boolean =>
  kind !== FileKind.Identification && kind !== FileKind.Crc;

/**
 * Returns the file's entry for this check and the parts of the file that a worker must read.
 *
 * - `prepare` reuses the previous entry when the file's size and ctime are unchanged, and creates a
 *   new entry otherwise.
 * - A worker reads the header when the entry is new or its header is unread. When an I/O error
 *   stopped the last read, every poll requests the header again and leaves `since` unchanged. When
 *   a header doesn't parse, ingest waits until the file changes before it reads the header again,
 *   because the same bytes would fail the same way.
 * - A worker hashes the file once its size and ctime have been stable for 2 minutes. `prepare`
 *   skips the hash when an earlier header read already shows that the file will be rejected.
 */
function prepare(
  file: ScannedFile,
  previous: SeenFile | undefined,
  {
    now,
    getFirstSeen,
  }: { now: Temporal.Instant; getFirstSeen: (file: ScannedFile) => Temporal.Instant },
): Pending {
  const unchanged =
    previous !== undefined && previous.size === file.size && previous.ctime.equals(file.ctime)
      ? previous
      : undefined;
  const ioFailed = unchanged?.header.kind === "failed" && unchanged.header.reason === "read_failed";
  const entry: SeenFile =
    unchanged !== undefined && !ioFailed
      ? { ...unchanged, header: isEdf(file) ? unchanged.header : { kind: "not_edf" } }
      : {
          size: file.size,
          ctime: file.ctime,
          since: unchanged?.since ?? getFirstSeen(file),
          header: isEdf(file) ? { kind: "unread" } : { kind: "not_edf" },
          sha256: null,
          rejectionLogged: unchanged?.rejectionLogged ?? false,
        };

  const header = entry.header.kind === "unread";
  const hash =
    entry.sha256 === null &&
    (header ? isStable(entry.since, now) : checkReadiness(previous, entry, now).state === "ready");

  return {
    file,
    previous,
    entry,
    need: header ? (hash ? "both" : "header") : hash ? "hash" : null,
  };
}

/** Returns `entry` with the header that the inspection read, or with the inspection's failure. */
function withHeader(entry: SeenFile, result: FileInspection | undefined): SeenFile {
  if (result?.kind === "failed") {
    return { ...entry, header: result };
  }

  const file = result?.header ?? null;

  return file === null ? entry : { ...entry, header: { kind: "read", file } };
}

const isSameVersion = (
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

    if (row !== undefined && !seen.has(file.path) && isSameVersion(file, row)) {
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
function findUnchangedNights(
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
        !isSameVersion(file, entry) ||
        row === undefined ||
        !isSameVersion(file, row)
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
            (file.size - header.file.header.headerBytes) / getRecordBytes(header.file),
          ),
        }
      : {};
  const failure = header.kind === "failed" ? { err: header.error } : {};

  logger.warn({ path: file.path, reason, size: file.size, ...counts, ...failure }, "file rejected");
}
