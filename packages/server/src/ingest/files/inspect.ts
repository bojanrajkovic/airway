// Reads the headers and hashes that the readiness check needs. The ingest workers run this code, so
// a rebuild that checks every file on the card doesn't block the main thread.
import { hash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import type { Attributes, Span } from "@opentelemetry/api";
import pMap from "p-map";
import {
  EdfFormatError,
  FIXED_BYTES,
  readHeader,
  type EdfFileHeaders,
  type EdfWarning,
} from "@airway/edf/header";
import {
  ATTR_AIRWAY_FILE_PATH,
  ATTR_EDF_FORMAT,
  ATTR_EDF_HEADER_COUNT,
  ATTR_EDF_RECORDS,
  ATTR_EDF_VERDICT,
  ATTR_EDF_WARNING_COUNT,
  ATTR_EDF_WARNING_HEADER_DATE,
  ATTR_EDF_WARNING_KIND,
  ATTR_EDF_WARNING_STARTDATE,
} from "../../attributes.ts";
import { ReadFailed, throwReadFailed, type CpapFolder } from "../../cpap-folder.ts";
import type { Logger } from "../../logger.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";
import { parseFile } from "./edf.ts";

/**
 * Contains a file's path, relative to the CPAP data folder, and the parts of the file that the
 * readiness check needs.
 */
export type FileRequest = { path: string; need: "header" | "hash" | "both" };

/**
 * Contains the result of a `FileRequest`. `header` is null for a `hash` request, and `sha256` is
 * null for a `header` request.
 */
type FileContents = { header: EdfFileHeaders | null; sha256: string | null };

/**
 * Represents the result of inspecting one file. `reason` is `read_failed` when the file system
 * couldn't read the file, and `bad_format` when the header didn't parse. It's a separate field
 * because `postMessage` doesn't preserve an error's class.
 */
export type FileInspection =
  | ({ kind: "inspected" } & FileContents)
  | { kind: "failed"; reason: "read_failed" | "bad_format"; error: Error };

// When the files aren't in the page cache, an inspection mostly waits for the disk, so each worker
// reads several files at the same time.
const CONCURRENT_FILES = 8;

// Returns a header warning's kind and details as span event attributes. The build fails here when
// a new warning kind has different fields.
function toWarningAttributes({ kind, headerDate, startdate }: EdfWarning): Attributes {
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
    span.addEvent("edf.warning", toWarningAttributes(warning));
    logger.warn({ path, warning }, "EDF header warning");
  }
}

async function readHeaderFromHandle(handle: FileHandle, path: string): Promise<EdfFileHeaders> {
  const { size } = await handle.stat().catch(throwReadFailed(path));

  const parseFirstBytes = async (length: number): Promise<EdfFileHeaders> => {
    const { buffer, bytesRead } = await handle
      .read(new Uint8Array(length), 0, length, 0)
      .catch(throwReadFailed(path));

    return parseFile(path, () => readHeader(buffer.subarray(0, bytesRead), size));
  };

  try {
    return await parseFirstBytes(Math.min(FIXED_BYTES, size));
  } catch (error) {
    // The first 256 bytes include the header's length. When the header is longer than that and the
    // file contains all of it, reads the whole header. When the file is shorter than its declared
    // header, rethrows the first `header_too_short` error.
    if (
      error instanceof EdfFormatError &&
      error.reason.kind === "header_too_short" &&
      error.reason.headerBytes > FIXED_BYTES &&
      error.reason.headerBytes <= size
    ) {
      return await parseFirstBytes(error.reason.headerBytes);
    }

    throw error;
  }
}

/** Reads headers and hashes from the CPAP data folder. */
export class FileInspector {
  private readonly log: Logger;

  constructor(
    private readonly folder: CpapFolder,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "FileInspector" });
  }

  /**
   * Inspects each file and returns the results in the order of `requests`. Returns a `failed`
   * result for a file that can't be read or parsed, and still inspects the other files. Logs each
   * read failure here, because `postMessage` drops the error's path and code.
   */
  async inspect(requests: readonly FileRequest[]): Promise<FileInspection[]> {
    return await pMap(requests, async (request) => await this.inspectOne(request), {
      concurrency: CONCURRENT_FILES,
    });
  }

  private async inspectOne(request: FileRequest): Promise<FileInspection> {
    try {
      return { kind: "inspected", ...(await this.read(request)) };
    } catch (error) {
      if (error instanceof ReadFailed) {
        this.log.warn({ path: request.path, err: error }, "file not read; retrying next poll");

        return { kind: "failed", reason: "read_failed", error };
      }

      if (error instanceof EdfFormatError) {
        return { kind: "failed", reason: "bad_format", error };
      }

      throw error;
    }
  }

  /**
   * Reads the file's header, its hash, or both, as `need` specifies. A `header` request reads only
   * the header's bytes. The other requests read the whole file once, so for `both`, the header and
   * the hash come from the same bytes.
   *
   * The span records the path. When the request includes the header, the span also records the
   * format, the size verdict, the number of whole records on disk, and the header's warnings.
   */
  @Traced()
  private async read({ path, need }: FileRequest): Promise<FileContents> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_FILE_PATH, path);

    if (need === "header") {
      return { header: this.report(span, path, await this.readHeader(path)), sha256: null };
    }

    const bytes = await this.folder.read(path);
    const header =
      need === "both"
        ? this.report(
            span,
            path,
            parseFile(path, () => readHeader(bytes)),
          )
        : null;

    return { header, sha256: hash("sha256", bytes) };
  }

  private async readHeader(path: string): Promise<EdfFileHeaders> {
    const handle = await this.folder.open(path);

    try {
      return await readHeaderFromHandle(handle, path);
    } finally {
      await handle.close();
    }
  }

  // Records the header on the span, logs its warnings, and returns the header.
  private report(span: Span, path: string, file: EdfFileHeaders): EdfFileHeaders {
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
  }
}
