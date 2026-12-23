import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { FileChecksum } from "@airway/contract/derived/values";
import { AIRSENSE } from "@airway/edf/airsense";
import type { CpapFile } from "@airway/synthetic/cpap-data";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import { EdfFiles } from "../../../src/ingest/files/edf.ts";
import {
  capturingLogger,
  flipByte,
  syntheticFolder,
  writeFolder,
} from "../../support/cpap-folder.ts";

const silent = pino({ level: "silent" });

const synthetic = (suffix: string): CpapFile => {
  const file = syntheticFolder(1).find(({ path }) => path.endsWith(suffix));

  if (file === undefined) {
    throw new Error(`expected a ${suffix} file`);
  }

  return file;
};

const missing = "DATALOG/20300101/missing_BRP.edf";

describe("EdfFiles.read", () => {
  it("reads a whole file's samples", async () => {
    const brp = synthetic("_BRP.edf");
    const edf = new EdfFiles(new CpapFolder(await writeFolder([brp])), silent);
    const read = await edf.read(brp.path, AIRSENSE.brp);

    expect(read.file.records).toBeGreaterThan(0);
    expect(read.file.samples["Flow.40ms"]).toHaveLength(read.file.records * 1500);
  });

  it("returns match and 0 bad records for an intact file with a .crc", async () => {
    const brp = synthetic("_BRP.edf");
    const edf = new EdfFiles(
      new CpapFolder(await writeFolder([brp, synthetic("_BRP.crc")])),
      silent,
    );
    const { check } = await edf.read(brp.path, AIRSENSE.brp);

    expect(check).toEqual({ path: brp.path, checksum: FileChecksum.Match, bad_records: 0 });
  });

  it("marks a file without a .crc unchecked", async () => {
    const brp = synthetic("_BRP.edf");
    const edf = new EdfFiles(new CpapFolder(await writeFolder([brp])), silent);
    const { check } = await edf.read(brp.path, AIRSENSE.brp);

    expect(check.checksum).toBe(FileChecksum.Unchecked);
  });

  it("reports a mismatch and a bad record after one byte of a record changes, and logs both", async () => {
    const brp = synthetic("_BRP.edf");
    // A BRP header is 1,024 bytes, so this byte is in the first record.
    const files = flipByte([brp, synthetic("_BRP.crc")], brp.path, 1024 + 5);
    const { logger, lines } = capturingLogger();
    const edf = new EdfFiles(new CpapFolder(await writeFolder(files)), logger);
    const { check } = await edf.read(brp.path, AIRSENSE.brp);

    expect(check).toEqual({ path: brp.path, checksum: FileChecksum.Mismatch, bad_records: 1 });
    expect(lines).toMatchObject([
      { level: "warn", path: brp.path, msg: "EDF file doesn't match its .crc" },
      { level: "warn", path: brp.path, badRecords: [0] },
    ]);
  });

  it("throws ReadFailed with the .crc's path when the .crc can't be read", async () => {
    const brp = synthetic("_BRP.edf");
    const crc = brp.path.replace(/\.edf$/v, ".crc");
    const root = await writeFolder([brp]);

    // Reading a folder fails with EISDIR.
    await mkdir(join(root, crc));

    await expect(
      new EdfFiles(new CpapFolder(root), silent).read(brp.path, AIRSENSE.brp),
    ).rejects.toMatchObject({ kind: "read_failed", path: crc, cause: { code: "EISDIR" } });
  });

  it("throws ReadFailed with the relative path when the file can't be read", async () => {
    const edf = new EdfFiles(new CpapFolder(await writeFolder([])), silent);

    await expect(edf.read(missing, AIRSENSE.brp)).rejects.toMatchObject({
      kind: "read_failed",
      path: missing,
      cause: { code: "ENOENT" },
    });
  });

  it("throws readEdf's error, with the path, for a file that doesn't match the file type", async () => {
    const pld = synthetic("_PLD.edf");
    const edf = new EdfFiles(new CpapFolder(await writeFolder([pld])), silent);

    await expect(edf.read(pld.path, AIRSENSE.brp)).rejects.toMatchObject({
      reason: { kind: "missing_signal", label: "Flow.40ms" },
      path: pld.path,
    });
  });
});
