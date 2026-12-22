// Reads EDF files from the CPAP data folder and runs each read in its own span. @airway/edf
// parses the bytes.
import type { FileHandle } from "node:fs/promises";
import type { Attributes, Span } from "@opentelemetry/api";
import { errAsync, okAsync, Result, ResultAsync } from "neverthrow";
import { FileChecksum } from "@airway/contract/derived/values";
import type { FileRow } from "@airway/derived/rows";
import type {
  DataLabel,
  EdfAnnotationFileType,
  EdfFileType,
  EdfSignalFileType,
} from "@airway/edf/airsense";
import { companionMatches } from "@airway/edf/checksum";
import {
  readEdf,
  type EdfAnnotationFile,
  type EdfFile,
  type EdfSignalFile,
} from "@airway/edf/file";
import {
  EdfFormatError,
  FIXED_BYTES,
  readHeader,
  type EdfFileHeaders,
  type EdfFormatReason,
  type EdfWarning,
} from "@airway/edf/header";
import {
  ATTR_AIRWAY_FILE_PATH,
  ATTR_EDF_BAD_RECORDS,
  ATTR_EDF_CHECKSUM,
  ATTR_EDF_FORMAT,
  ATTR_EDF_HEADER_COUNT,
  ATTR_EDF_RECORDS,
  ATTR_EDF_VERDICT,
  ATTR_EDF_WARNING_COUNT,
  ATTR_EDF_WARNING_HEADER_DATE,
  ATTR_EDF_WARNING_KIND,
  ATTR_EDF_WARNING_STARTDATE,
} from "../../attributes.ts";
import { isNotFound, readFailed, type CpapFolder, type ReadFailed } from "../../cpap-folder.ts";
import type { Logger } from "../../logger.ts";
import { currentSpan, Traced } from "../../telemetry.ts";

/**
 * Reports why a file in the CPAP data folder couldn't be read or parsed. `path` is the file's path
 * relative to the CPAP data folder.
 */
export type EdfFileError = (EdfFormatReason & { path: string }) | ReadFailed;

/** Returns `error.reason` when `error` is an `EdfFormatError`, and rethrows any other error. */
export function formatReason(error: unknown): EdfFormatReason {
  if (error instanceof EdfFormatError) {
    return error.reason;
  }

  throw error;
}

// Adds the file's path to the `reason` of an `EdfFormatError`. The functions that parse a file's
// bytes don't receive the path.
const withPath =
  (path: string) =>
  (error: unknown): EdfFileError => ({ ...formatReason(error), path });

// Returns a header warning's kind and details as span event attributes. The build fails here when
// a new warning kind has different fields.
function warningAttributes({ kind, headerDate, startdate }: EdfWarning): Attributes {
  return {
    [ATTR_EDF_WARNING_KIND]: kind,
    [ATTR_EDF_WARNING_HEADER_DATE]: headerDate.toString(),
    [ATTR_EDF_WARNING_STARTDATE]: startdate.toString(),
  };
}

// Adds an `edf.warning` span event for each header warning, and logs the warning at `warn` with
// `path`.
function reportWarnings(
  span: Span,
  logger: Logger,
  path: string,
  warnings: readonly EdfWarning[],
): void {
  span.setAttribute(ATTR_EDF_WARNING_COUNT, warnings.length);

  for (const warning of warnings) {
    span.addEvent("edf.warning", warningAttributes(warning));
    logger.warn({ path, warning }, "EDF header warning");
  }
}

function headerFromHandle(
  handle: FileHandle,
  path: string,
): ResultAsync<EdfFileHeaders, EdfFileError> {
  const readFirstBytes = (length: number): ResultAsync<Uint8Array, ReadFailed> =>
    ResultAsync.fromPromise(
      handle.read(new Uint8Array(length), 0, length, 0),
      readFailed(path),
    ).map(({ buffer, bytesRead }) => buffer.subarray(0, bytesRead));
  const parse = Result.fromThrowable(readHeader, withPath(path));

  return ResultAsync.fromPromise(handle.stat(), readFailed(path)).andThen(({ size }) =>
    readFirstBytes(Math.min(FIXED_BYTES, size))
      .andThen((bytes) => parse(bytes, size))
      // Reads the rest of the header when the first 256 bytes declare a longer one. When the file is
      // shorter than its declared header, the code skips the second read and returns the first
      // `header_too_short` error.
      .orElse((error) =>
        error.kind === "header_too_short" &&
        error.headerBytes > FIXED_BYTES &&
        error.headerBytes <= size
          ? readFirstBytes(error.headerBytes).andThen((bytes) => parse(bytes, size))
          : errAsync(error),
      ),
  );
}

// Closes `handle` after `work` settles, whether `work` succeeds or fails.
function closeAfter<T, E>(handle: FileHandle, work: ResultAsync<T, E>): ResultAsync<T, E> {
  return new ResultAsync(
    (async () => {
      try {
        return await work;
      } finally {
        await handle.close();
      }
    })(),
  );
}

/**
 * Resolves to the `path`, `checksum`, and `bad_records` columns of a file's `files` row, which the
 * two checksum checks fill.
 */
export type FileCheck = Pick<FileRow, "path" | "checksum" | "bad_records">;

/** Pairs a file that `EdfFiles.read` parsed with its checksum checks. */
export type CheckedFile<T> = { file: T; check: FileCheck };

// Reads the .crc beside the EDF file at `path`. Returns null when the file has no .crc, and an
// error with the .crc's path when it can't read the .crc.
function readCompanion(
  folder: Pick<CpapFolder, "read">,
  path: string,
): ResultAsync<Uint8Array | null, EdfFileError> {
  const crcPath = path.replace(/\.edf$/v, ".crc");

  return folder
    .read(crcPath)
    .map((bytes): Uint8Array | null => bytes)
    .orElse((error) => (isNotFound(error.cause) ? okAsync(null) : errAsync(error)));
}

/**
 * Reads EDF files from the CPAP data folder. Each read runs in its own span, which records the
 * file's path.
 */
export class EdfFiles {
  private readonly log: Logger;

  constructor(
    private readonly folder: Pick<CpapFolder, "read" | "open">,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "EdfFiles" });
  }

  /**
   * Reads only the header of the EDF file at `path` and checks the file's size against it. `path`
   * is relative to the CPAP data folder. The method reads the first 256 bytes, which include the
   * header's length, and then reads the rest of the header. The method's span records the path, the
   * format, the size verdict, the number of whole records on disk, and the warning count. The
   * method adds an `edf.warning` span event for each header warning and logs the warning at `warn`.
   */
  @Traced()
  readHeader(path: string): ResultAsync<EdfFileHeaders, EdfFileError> {
    const span = currentSpan();
    span.setAttribute(ATTR_AIRWAY_FILE_PATH, path);

    return this.folder
      .open(path)
      .andThen((handle) => closeAfter(handle, headerFromHandle(handle, path)))
      .map((file) => {
        span.setAttributes({
          [ATTR_EDF_FORMAT]: file.header.format,
          [ATTR_EDF_VERDICT]: file.size.verdict,
        });
        if (file.size.verdict !== "reject") {
          span.setAttributes({
            [ATTR_EDF_RECORDS]: file.size.records,
            [ATTR_EDF_HEADER_COUNT]: file.size.header,
          });
        }

        reportWarnings(span, this.log, path, file.warnings);

        return file;
      });
  }

  /**
   * Reads the whole EDF file at `path` and parses it with `readEdf` as `type`. It decodes the data
   * signals in `labels`, or every data signal of `type` when `labels` is left out. `path` is
   * relative to the CPAP data folder. It also compares the file with the `.crc` beside it, and sets
   * the checksum to `unchecked` when the file has no `.crc`. The method's span records the path,
   * the format, the number of whole records on disk, the warning count, the checksum result, and
   * the number of bad records. This method only counts the header's warnings, because `readHeader`
   * logged them when the readiness check read the header. It logs a `.crc` mismatch and the bad
   * records at `warn`.
   *
   * Returns `read_failed`, with the path of the file that failed, when it can't read the file or
   * its `.crc`. Returns `readEdf`'s error for a file that doesn't match `type`.
   */
  read<F extends EdfSignalFileType, L extends DataLabel<F> = DataLabel<F>>(
    path: string,
    type: F,
    labels?: readonly L[],
  ): ResultAsync<CheckedFile<EdfSignalFile<L>>, EdfFileError>;
  read<F extends EdfAnnotationFileType>(
    path: string,
    type: F,
  ): ResultAsync<CheckedFile<EdfFile<F>>, EdfFileError>;
  @Traced()
  read(
    path: string,
    type: EdfFileType,
    labels?: readonly string[],
  ): ResultAsync<CheckedFile<EdfSignalFile<string> | EdfAnnotationFile>, EdfFileError> {
    const span = currentSpan();
    span.setAttribute(ATTR_AIRWAY_FILE_PATH, path);

    return this.folder
      .read(path)
      .andThen((bytes) =>
        Result.fromThrowable(
          () => ({ bytes, file: readEdf(bytes, type, labels) }),
          withPath(path),
        )(),
      )
      .andThen(({ bytes, file }) =>
        readCompanion(this.folder, path).map((crc) => ({
          file,
          check: {
            path,
            checksum:
              crc === null
                ? FileChecksum.Unchecked
                : companionMatches(bytes, crc)
                  ? FileChecksum.Match
                  : FileChecksum.Mismatch,
            bad_records: file.badRecords.length,
          },
        })),
      )
      .map((read) => {
        const { file, check } = read;

        span.setAttributes({
          [ATTR_EDF_FORMAT]: file.header.format,
          [ATTR_EDF_RECORDS]: file.records,
          [ATTR_EDF_WARNING_COUNT]: file.warnings.length,
          [ATTR_EDF_CHECKSUM]: check.checksum,
          [ATTR_EDF_BAD_RECORDS]: file.badRecords.length,
        });

        if (check.checksum === FileChecksum.Mismatch) {
          this.log.warn({ path }, "EDF file doesn't match its .crc");
        }

        if (file.badRecords.length > 0) {
          this.log.warn(
            { path, badRecords: file.badRecords },
            "EDF records don't match their Crc16",
          );
        }

        return read;
      });
  }
}
