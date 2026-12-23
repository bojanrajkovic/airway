import { createHash } from "node:crypto";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FileKind } from "@airway/contract/derived/values";
import { EdgeCaseName } from "@airway/synthetic/cases";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { CpapFolder } from "../../../src/cpap-folder.ts";
import type { SeenFile } from "../../../src/ingest/files/readiness.ts";
import { FolderScanner, type ScannedFile } from "../../../src/ingest/files/scan.ts";
import {
  FileVersions,
  type FileStates,
  type ImportedFile,
} from "../../../src/ingest/files/versions.ts";
import { FileInspector, type FileRequest } from "../../../src/ingest/files/inspect.ts";
import type { Logger } from "../../../src/logger.ts";
import { capturingLogger, syntheticFolder, writeFolder } from "../../support/cpap-folder.ts";

const t0 = Temporal.Instant.from("2030-01-08T14:00:00Z");
const at = (minutes: number): Temporal.Instant => t0.add({ minutes });

const silent = pino({ level: "silent" });

/**
 * Groups the scan and the readiness check of the CPAP data folder at one root. `requests` contains
 * the requests that the latest poll sent to the inspector.
 */
type Steps = { scanner: FolderScanner; versions: FileVersions; requests: FileRequest[] };

function stepsFor(root: string, logger: Logger = silent): Steps {
  const folder = new CpapFolder(root);
  const inspector = new FileInspector(folder, logger);
  const requests: FileRequest[] = [];

  return {
    scanner: new FolderScanner(folder),
    versions: new FileVersions(
      {
        inspect: async (sent) => {
          requests.push(...sent);

          return await inspector.inspect(sent);
        },
      },
      logger,
    ),
    requests,
  };
}

/**
 * Describes one poll's file states, the number of headers and hashes that the poll requested, and
 * the number of files it read.
 */
type Poll = FileStates & { reads: number; hashes: number; files: number };

async function poll(
  steps: Steps,
  seen: Map<string, SeenFile>,
  now: Temporal.Instant,
  {
    getFirstSeen = () => now,
    imported = [],
  }: {
    getFirstSeen?: (file: ScannedFile) => Temporal.Instant;
    imported?: readonly ImportedFile[];
  } = {},
): Promise<Poll> {
  steps.requests.length = 0;
  const scan = await steps.scanner.scan();
  const states = await steps.versions.check(seen, scan, { now, getFirstSeen, imported });
  const count = (need: FileRequest["need"]): number =>
    steps.requests.filter((request) => request.need === need || request.need === "both").length;

  return {
    ...states,
    reads: count("header"),
    hashes: count("hash"),
    files: steps.requests.length,
  };
}

describe("FileVersions.check", () => {
  it("makes a new file wait, hashes the file once it's ready, and reuses the hash on later polls", async () => {
    const files = syntheticFolder(1);
    const steps = stepsFor(await writeFolder(files));
    const seen = new Map<string, SeenFile>();

    const first = await poll(steps, seen, at(0));
    const kept = first.waiting.length;
    expect(first).toMatchObject({ ready: [], rejected: [], hashes: 0 });
    // Identification.tgt and the .crc files aren't EDF, so `check` reads a header from
    // every other file.
    expect(first.reads).toBe(
      first.waiting.filter(({ kind }) => kind !== FileKind.Identification && kind !== FileKind.Crc)
        .length,
    );

    const second = await poll(steps, seen, at(2));
    expect(second).toMatchObject({ waiting: [], rejected: [], reads: 0, hashes: kept });
    const str = files.find(({ path }) => path === "STR.edf");
    expect(second.ready.find(({ path }) => path === "STR.edf")?.sha256).toBe(
      createHash("sha256")
        .update(str?.bytes ?? new Uint8Array())
        .digest("hex"),
    );

    const third = await poll(steps, seen, at(7));
    expect(third).toMatchObject({ reads: 0, hashes: 0 });
    expect(third.ready).toHaveLength(kept);
  });

  it("makes a file rewritten at the same size wait 2 minutes, then hashes the file again", async () => {
    const files = syntheticFolder(1);
    const root = await writeFolder(files);
    const steps = stepsFor(root);
    const seen = new Map<string, SeenFile>();
    await poll(steps, seen, at(0));
    const before = (await poll(steps, seen, at(2))).ready.find(({ path }) => path === "STR.edf");

    const str = files.find(({ path }) => path === "STR.edf")?.bytes.slice() ?? new Uint8Array();
    str[str.length - 1] = (str.at(-1) ?? 0) ^ 0xff;
    await writeFile(join(root, "STR.edf"), str);

    const changed = await poll(steps, seen, at(10));
    expect(changed.waiting.map(({ path }) => path)).toEqual(["STR.edf"]);
    expect(changed.reads).toBe(1);

    const after = (await poll(steps, seen, at(12))).ready.find(({ path }) => path === "STR.edf");
    expect(after?.size).toBe(before?.size);
    expect(after?.sha256).not.toBe(before?.sha256);
  });

  it("rejects a truncated BRP file and logs one warning with its record counts", async () => {
    const { logger, lines } = capturingLogger();
    const steps = stepsFor(
      await writeFolder(syntheticFolder(0, [EdgeCaseName.DamagedFiles])),
      logger,
    );
    const seen = new Map<string, SeenFile>();

    await poll(steps, seen, at(0));
    const { rejected } = await poll(steps, seen, at(2));
    await poll(steps, seen, at(7));

    expect(rejected).toEqual([expect.objectContaining({ kind: "brp", reason: "truncated" })]);
    const logged = lines.filter(({ msg }) => msg === "file rejected");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      level: "warn",
      path: rejected[0]?.path,
      reason: "truncated",
    });
    expect(Number(logged[0]?.["recordsOnDisk"])).toBeLessThan(
      Number(logged[0]?.["declaredRecords"]),
    );
  });

  it("reads a header again after an I/O failure, and logs each failure", async () => {
    const { logger, lines } = capturingLogger();
    const root = await writeFolder(syntheticFolder(1));
    const steps = stepsFor(root, logger);
    const seen = new Map<string, SeenFile>();
    await chmod(join(root, "STR.edf"), 0o000);

    await poll(steps, seen, at(0));
    const failing = await poll(steps, seen, at(2));
    await chmod(join(root, "STR.edf"), 0o644);
    // chmod changes the ctime, so the recovered file waits 2 minutes before it's ready.
    await poll(steps, seen, at(7));
    const recovered = await poll(steps, seen, at(9));

    expect(failing.rejected.map(({ path }) => path)).toEqual(["STR.edf"]);
    expect(recovered.ready.map(({ path }) => path)).toContain("STR.edf");
    expect(recovered.rejected).toEqual([]);
    const logged = lines.filter(({ msg }) => msg === "file not read; retrying next poll");
    expect(logged).toHaveLength(2);
    expect(logged[0]).toMatchObject({
      path: "STR.edf",
      err: { kind: "read_failed", path: "STR.edf", cause: { code: "EACCES" } },
    });
  });

  it("makes a file ready on the first check when `getFirstSeen` returns a ctime older than 2 minutes", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(1)));
    const byCtime = (file: ScannedFile): Temporal.Instant => file.ctime;

    const later = await poll(steps, new Map(), Temporal.Now.instant().add({ minutes: 3 }), {
      getFirstSeen: byCtime,
    });

    expect(later).toMatchObject({ waiting: [], rejected: [], hashes: later.ready.length });
    expect(later.ready.length).toBeGreaterThan(0);
    // The check sends one request per file, even when it needs both the header and the hash.
    expect(later.reads).toBeGreaterThan(0);
    expect(later.files).toBe(later.ready.length);
  });

  it("lists the ready files in scan order when it checks more files than the inspector reads at once", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(4)));
    const scan = await steps.scanner.scan();
    const byCtime = (file: ScannedFile): Temporal.Instant => file.ctime;

    const { ready } = await poll(steps, new Map(), Temporal.Now.instant().add({ minutes: 3 }), {
      getFirstSeen: byCtime,
    });

    expect(scan.files.length).toBeGreaterThan(16);
    expect(ready.map(({ path }) => path)).toEqual(scan.files.map(({ path }) => path));
  });

  it("makes a file wait when `getFirstSeen` returns a ctime from the last 2 minutes", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(1)));
    const byCtime = (file: ScannedFile): Temporal.Instant => file.ctime;

    const soon = await poll(steps, new Map(), Temporal.Now.instant().add({ seconds: 30 }), {
      getFirstSeen: byCtime,
    });

    expect(soon.ready).toEqual([]);
    expect(soon.waiting.length).toBeGreaterThan(0);
  });

  it("removes a path from `seen` when the folder no longer has that file", async () => {
    const files = syntheticFolder(1);
    const root = await writeFolder(files);
    const steps = stepsFor(root);
    const seen = new Map<string, SeenFile>();
    await poll(steps, seen, at(0));

    await rm(join(root, "Identification.tgt"));
    await poll(steps, seen, at(2));

    expect(seen.has("Identification.tgt")).toBe(false);
  });
});
describe("FileVersions.check with imported files", () => {
  // Returns the folder's ready files as `files` rows, as a poll would read them after a restart.
  async function importedFrom(steps: Steps): Promise<ImportedFile[]> {
    const seen = new Map<string, SeenFile>();
    await poll(steps, seen, at(0));

    return (await poll(steps, seen, at(2))).ready.map(({ path, size, sha256, ctime }) => ({
      path,
      size,
      sha256,
      // `files.ctime` has microsecond precision.
      ctime: ctime.round({ smallestUnit: "microsecond", roundingMode: "trunc" }),
    }));
  }

  const inNight = ({ path }: { path: string }): boolean => path.startsWith("DATALOG/");
  const sortedPaths = (files: readonly { path: string }[]): string[] =>
    files.map(({ path }) => path).toSorted((a, b) => a.localeCompare(b));

  it("reads only STR.edf's header and skips every hash when every file matches its row", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(2)));
    const imported = await importedFrom(steps);

    const first = await poll(steps, new Map(), at(10), { imported });

    expect(first.unchanged).toHaveLength(imported.filter(inNight).length);
    expect(first.unchanged.map(({ sha256 }) => sha256)).toEqual(
      imported.filter(inNight).map(({ sha256 }) => sha256),
    );
    // STR.edf is the only EDF file outside the night folders.
    expect(sortedPaths(first.ready)).toEqual(sortedPaths(imported.filter((row) => !inNight(row))));
    expect(first).toMatchObject({ waiting: [], rejected: [], reads: 1, hashes: 0 });
  });

  it("lists the same files in `unchanged` on the next poll and skips every header read and hash", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(2)));
    const imported = await importedFrom(steps);
    const seen = new Map<string, SeenFile>();
    await poll(steps, seen, at(10), { imported });

    const second = await poll(steps, seen, at(15), { imported });

    expect(second.unchanged).toHaveLength(imported.filter(inNight).length);
    expect(sortedPaths(second.ready)).toEqual(sortedPaths(imported.filter((row) => !inNight(row))));
    expect(second).toMatchObject({ waiting: [], reads: 0, hashes: 0 });
  });

  it("reads every header of a night when one of its files changed, and hashes only that file", async () => {
    const root = await writeFolder(syntheticFolder(2));
    const steps = stepsFor(root);
    const imported = await importedFrom(steps);
    const changed = imported.find(({ path }) => path.endsWith("_BRP.edf"));
    const night = changed?.path.split("/")[1] ?? "";
    const others = imported.filter(
      ({ path }) => path.startsWith(`DATALOG/${night}/`) && path !== changed?.path,
    );
    const ready = [...others, ...imported.filter((row) => !inNight(row))];
    await writeFile(
      join(root, changed?.path ?? ""),
      await readFile(join(root, changed?.path ?? "")),
    );
    const seen = new Map<string, SeenFile>();

    const first = await poll(steps, seen, at(10), { imported });
    const second = await poll(steps, seen, at(12), { imported });

    // The rewritten file waits 2 minutes. The night's other files are ready at once, with their
    // headers read and their rows' hashes.
    expect(first.waiting.map(({ path }) => path)).toContain(changed?.path);
    expect(sortedPaths(first.ready)).toEqual(sortedPaths(ready));
    expect(first.ready.map(({ sha256 }) => sha256).toSorted((a, b) => a.localeCompare(b))).toEqual(
      ready.map(({ sha256 }) => sha256).toSorted((a, b) => a.localeCompare(b)),
    );
    expect(first.hashes).toBe(0);
    expect(first.unchanged).toHaveLength(imported.filter(inNight).length - others.length - 1);
    // The poll reads the headers of STR.edf, the rewritten file, and the night's other EDF files.
    expect(first.reads).toBe(2 + others.filter(({ path }) => path.endsWith(".edf")).length);
    expect(second.ready.map(({ path }) => path)).toContain(changed?.path);
    expect(second.hashes).toBeGreaterThan(0);
    expect(second.unchanged).toHaveLength(first.unchanged.length);
  });

  it("lists a night's files in `ready` when `seen` contains the files and `imported` is missing their rows", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(2)));
    const imported = await importedFrom(steps);
    const seen = new Map<string, SeenFile>();
    await poll(steps, seen, at(10), { imported });
    const night = imported.find(inNight)?.path.split("/")[1] ?? "";
    const ofNight = ({ path }: { path: string }): boolean => path.startsWith(`DATALOG/${night}/`);

    const next = await poll(steps, seen, at(15), {
      imported: imported.filter((row) => !ofNight(row)),
    });

    expect(sortedPaths(next.ready.filter(ofNight))).toEqual(sortedPaths(imported.filter(ofNight)));
    expect(next.unchanged.some(ofNight)).toBe(false);
    expect(next.unchanged.length).toBeGreaterThan(0);
    expect(next).toMatchObject({ waiting: [], hashes: 0 });
  });

  it("makes every file wait when the rows' ctimes differ from the files'", async () => {
    const steps = stepsFor(await writeFolder(syntheticFolder(1)));
    const imported = (await importedFrom(steps)).map((row) => ({
      ...row,
      ctime: row.ctime.subtract({ seconds: 1 }),
    }));

    const first = await poll(steps, new Map(), at(10), { imported });

    expect(first).toMatchObject({ unchanged: [], ready: [], hashes: 0 });
    expect(first.waiting).toHaveLength(imported.length);
  });
});
