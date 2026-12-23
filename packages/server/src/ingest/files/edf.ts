// Reads EDF files from the CPAP data folder and runs each read in its own span. @airway/edf
// parses the bytes.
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
import { EdfFormatError } from "@airway/edf/header";
import {
  ATTR_AIRWAY_FILE_PATH,
  ATTR_EDF_BAD_RECORDS,
  ATTR_EDF_CHECKSUM,
  ATTR_EDF_FORMAT,
  ATTR_EDF_RECORDS,
  ATTR_EDF_WARNING_COUNT,
} from "../../attributes.ts";
import { isNotFound, ReadFailed, type CpapFolder } from "../../cpap-folder.ts";
import type { Logger } from "../../logger.ts";
import { currentSpan, Traced } from "../../telemetry.ts";

/**
 * Returns the path of the file that `error` is about, or undefined when `error` isn't a
 * `ReadFailed` or an `EdfFormatError`.
 */
export const failedPath = (error: unknown): string | undefined =>
  error instanceof ReadFailed || error instanceof EdfFormatError ? error.path : undefined;

/**
 * Calls `parse` and returns its result. When `parse` throws an `EdfFormatError`, sets the error's
 * `path` and rethrows the error.
 */
export function parseFile<T>(path: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof EdfFormatError) {
      error.path = path;
    }

    throw error;
  }
}

/**
 * Resolves to the `path`, `checksum`, and `bad_records` columns of a file's `files` row, which the
 * two checksum checks fill.
 */
export type FileCheck = Pick<FileRow, "path" | "checksum" | "bad_records">;

/** Pairs a file that `EdfFiles.read` parsed with its checksum checks. */
export type CheckedFile<T> = { file: T; check: FileCheck };

// Reads the .crc beside the EDF file at `path`. Returns null when the file has no .crc. Throws a
// `ReadFailed` with the .crc's path when it can't read the .crc.
async function readCompanion(
  folder: Pick<CpapFolder, "read">,
  path: string,
): Promise<Uint8Array | null> {
  try {
    return await folder.read(path.replace(/\.edf$/v, ".crc"));
  } catch (error) {
    if (error instanceof ReadFailed && isNotFound(error.cause)) {
      return null;
    }

    throw error;
  }
}

/**
 * Reads EDF files from the CPAP data folder. Each read runs in its own span, which records the
 * file's path.
 */
export class EdfFiles {
  private readonly log: Logger;

  constructor(
    private readonly folder: Pick<CpapFolder, "read">,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "EdfFiles" });
  }

  /**
   * Reads the whole EDF file at `path` and parses it with `readEdf` as `type`. It decodes the data
   * signals in `labels`, or every data signal of `type` when `labels` is left out. `path` is
   * relative to the CPAP data folder. It also compares the file with the `.crc` beside it, and sets
   * the checksum to `unchecked` when the file has no `.crc`. The method's span records the path,
   * the format, the number of whole records on disk, the warning count, the checksum result, and
   * the number of bad records. This method only counts the header's warnings, because
   * `FileInspector` logged them when the readiness check read the header. It logs a `.crc` mismatch
   * and the bad records at `warn`.
   *
   * Throws a `ReadFailed` when it can't read the file or its `.crc`. The error's `path` is the
   * path of the file that it couldn't read. Throws an `EdfFormatError` with the file's path when
   * the file doesn't match `type`.
   */
  read<F extends EdfSignalFileType, L extends DataLabel<F> = DataLabel<F>>(
    path: string,
    type: F,
    labels?: readonly L[],
  ): Promise<CheckedFile<EdfSignalFile<L>>>;
  read<F extends EdfAnnotationFileType>(path: string, type: F): Promise<CheckedFile<EdfFile<F>>>;
  @Traced()
  async read(
    path: string,
    type: EdfFileType,
    labels?: readonly string[],
  ): Promise<CheckedFile<EdfSignalFile<string> | EdfAnnotationFile>> {
    const span = currentSpan();
    span.setAttribute(ATTR_AIRWAY_FILE_PATH, path);

    const bytes = await this.folder.read(path);
    const file = parseFile(path, () => readEdf(bytes, type, labels));
    const crc = await readCompanion(this.folder, path);
    const checksum =
      crc === null
        ? FileChecksum.Unchecked
        : companionMatches(bytes, crc)
          ? FileChecksum.Match
          : FileChecksum.Mismatch;

    span.setAttributes({
      [ATTR_EDF_FORMAT]: file.header.format,
      [ATTR_EDF_RECORDS]: file.records,
      [ATTR_EDF_WARNING_COUNT]: file.warnings.length,
      [ATTR_EDF_CHECKSUM]: checksum,
      [ATTR_EDF_BAD_RECORDS]: file.badRecords.length,
    });

    if (checksum === FileChecksum.Mismatch) {
      this.log.warn({ path }, "EDF file doesn't match its .crc");
    }

    if (file.badRecords.length > 0) {
      this.log.warn({ path, badRecords: file.badRecords }, "EDF records don't match their Crc16");
    }

    return { file, check: { path, checksum, bad_records: file.badRecords.length } };
  }
}
