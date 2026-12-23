// Reads the CPAP data folder and reports why a read failed.
import type { BigIntStats, Dirent } from "node:fs";
import { open, readdir, readFile, stat, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

/**
 * Reports that the file system couldn't read a file or folder. `path` is relative to the CPAP data
 * folder, and is `.` for the folder itself. `cause` is the error that the read threw.
 */
export class ReadFailed extends Error {
  override readonly name = "ReadFailed";
  readonly kind = "read_failed";

  constructor(
    readonly path: string,
    options: ErrorOptions,
  ) {
    super(`can't read ${path}`, options);
  }
}

/** Returns a `catch` handler that wraps a read's error in a `ReadFailed` for `path` and throws it. */
export const throwReadFailed =
  (path: string) =>
  (cause: unknown): never => {
    throw new ReadFailed(path, { cause });
  };

/** Tells whether a read's error means the file doesn't exist. */
export const isNotFound = (cause: unknown): boolean =>
  cause instanceof Error && "code" in cause && cause.code === "ENOENT";

/**
 * Reads files and folders in the CPAP data folder. Every method takes a path relative to that
 * folder, and throws `ReadFailed` with that path when the read fails.
 */
export class CpapFolder {
  constructor(private readonly root: string) {}

  /** Reads the whole file at `path`. */
  async read(path: string): Promise<Uint8Array<ArrayBuffer>> {
    return await readFile(join(this.root, path)).catch(throwReadFailed(path));
  }

  /** Opens the file at `path` for reading. The caller closes the handle. */
  async open(path: string): Promise<FileHandle> {
    return await open(join(this.root, path), "r").catch(throwReadFailed(path));
  }

  /** Returns the size of the file at `path` and its timestamps in nanoseconds. */
  async stat(path: string): Promise<BigIntStats> {
    return await stat(join(this.root, path), { bigint: true }).catch(throwReadFailed(path));
  }

  /** Lists the entries of the folder at `path`, or of the CPAP data folder when `path` is `.`. */
  async list(path: string): Promise<Dirent[]> {
    return await readdir(join(this.root, path), { withFileTypes: true }).catch(
      throwReadFailed(path),
    );
  }
}
