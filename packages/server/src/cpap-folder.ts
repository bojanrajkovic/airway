// Reads the CPAP data folder and reports why a read failed.
import type { BigIntStats, Dirent } from "node:fs";
import { open, readdir, readFile, stat, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { ResultAsync } from "neverthrow";

/**
 * Reports that the file system couldn't read a file or folder. `path` is relative to the CPAP data
 * folder, and is `.` for the folder itself. `cause` is the error that the read threw.
 */
export type ReadFailed = { kind: "read_failed"; path: string; cause: unknown };

/** Returns a function that turns a read's thrown error into a `ReadFailed` for `path`. */
export const readFailed =
  (path: string) =>
  (cause: unknown): ReadFailed => ({ kind: "read_failed", path, cause });

/** Tells whether a read's error means the file doesn't exist. */
export const isNotFound = (cause: unknown): boolean =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

/**
 * Reads files and folders in the CPAP data folder. Every method takes a path relative to that
 * folder, and returns `read_failed` with that path when the read fails.
 */
export class CpapFolder {
  constructor(private readonly root: string) {}

  /** Reads the whole file at `path`. */
  read(path: string): ResultAsync<Uint8Array<ArrayBuffer>, ReadFailed> {
    return ResultAsync.fromPromise(readFile(join(this.root, path)), readFailed(path));
  }

  /** Opens the file at `path` for reading. The caller closes the handle. */
  open(path: string): ResultAsync<FileHandle, ReadFailed> {
    return ResultAsync.fromPromise(open(join(this.root, path), "r"), readFailed(path));
  }

  /** Returns the size of the file at `path` and its timestamps in nanoseconds. */
  stat(path: string): ResultAsync<BigIntStats, ReadFailed> {
    return ResultAsync.fromPromise(stat(join(this.root, path), { bigint: true }), readFailed(path));
  }

  /** Lists the entries of the folder at `path`, or of the CPAP data folder when `path` is `.`. */
  list(path: string): ResultAsync<Dirent[], ReadFailed> {
    return ResultAsync.fromPromise(
      readdir(join(this.root, path), { withFileTypes: true }),
      readFailed(path),
    );
  }
}
