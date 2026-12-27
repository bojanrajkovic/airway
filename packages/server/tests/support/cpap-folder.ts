import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Writable } from "node:stream";
import { onTestFinished } from "vitest";
import { z } from "zod";
import { FileKind } from "@airway/contract/derived/values";
import { transformer } from "@airway/contract/transformer";
import type { DerivedRows } from "@airway/derived/rows";
import type { UsedStrDay } from "@airway/derived/str";
import { readHeader } from "@airway/edf/header";
import type { EdgeCaseName } from "@airway/synthetic/cases";
import { buildCpapData, type CpapFile } from "@airway/synthetic/cpap-data";
import { buildStrFile } from "@airway/synthetic/files";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { LogLevel } from "../../src/config.ts";
import { CpapFolder } from "../../src/cpap-folder.ts";
import { EdfFiles } from "../../src/ingest/files/edf.ts";
import { FileInspector } from "../../src/ingest/files/inspect.ts";
import { BreathReader } from "../../src/ingest/night/breaths.ts";
import { EventScorer, type EveFile } from "../../src/ingest/night/events.ts";
import {
  createNightComputation,
  toNightFailed,
  type NightComputation,
} from "../../src/ingest/night/night.ts";
import { SampleReader } from "../../src/ingest/night/samples.ts";
import { isEveFile, isSegmentFile, planTasks } from "../../src/ingest/night/planner.ts";
import {
  planSegments,
  type NightFiles,
  type PlannedNight,
  type SegmentFile,
} from "../../src/ingest/night/segments.ts";
import { readStr } from "../../src/ingest/files/str.ts";
import { createLogger, type Logger } from "../../src/logger.ts";
import { getNightFileKind, ROOT_FILES, type ScannedFile } from "../../src/ingest/files/scan.ts";
import type { WorkerThreads } from "../../src/ingest/workers/threads.ts";
import { encodeInspection, encodeNight } from "../../src/ingest/workers/wire.ts";
import type { FileStates } from "../../src/ingest/files/versions.ts";
import { withClient } from "@airway/testing/postgres";
import { testCore, type TestCore } from "./core.ts";

/**
 * Returns the files of a synthetic CPAP data folder. The folder has `nights` plain nights from seed 3,
 * followed by the `cases` edge cases.
 */
export function syntheticFolder(nights: number, cases: readonly EdgeCaseName[] = []): CpapFile[] {
  const model = generateSyntheticNights({ seed: 3, nights, cases });

  return buildCpapData(model.nights, model.zone);
}

/**
 * Returns the synthetic folder after STR.edf restarted its history. DATALOG still has every night of
 * `syntheticFolder(nights)`, but STR.edf starts at the night with index `from`.
 */
export function restartedFolder(nights: number, from: number): CpapFile[] {
  const model = generateSyntheticNights({ seed: 3, nights, cases: [] });
  const str = buildStrFile(model.nights.slice(from), model.zone);

  return syntheticFolder(nights).map((file) =>
    file.path === "STR.edf" ? { ...file, bytes: str } : file,
  );
}

const CTIME = Temporal.Instant.from("2030-03-01T12:00:00Z");

// Caches each folder's file states, because every per-night helper below sorts the whole folder.
const sorted = new WeakMap<readonly CpapFile[], FileStates>();

/**
 * Sorts a synthetic folder's files as the readiness check does after every file's size stops
 * changing:
 *
 * - A file that fails the size check is rejected.
 * - Every other file is ready, with its SHA-256 and, for an EDF file, its headers.
 *
 * Like the scan, it skips SAD and CSL files and their `.crc` files.
 */
export function fileStates(files: readonly CpapFile[]): FileStates {
  const cached = sorted.get(files);

  if (cached !== undefined) {
    return cached;
  }

  const states: FileStates = { ready: [], waiting: [], rejected: [], unchanged: [] };

  for (const { path, bytes } of files) {
    const folder = /^DATALOG\/(?<night>\d{8})\//v.exec(path)?.groups?.["night"];
    const kind = folder === undefined ? ROOT_FILES[path] : getNightFileKind(path);

    if (kind === undefined) {
      continue;
    }

    const night = folder === undefined ? null : Temporal.PlainDate.from(folder);
    const scanned = { path, kind, night, size: bytes.length, ctime: CTIME, mtime: CTIME };
    const isEdf = kind !== FileKind.Crc && kind !== FileKind.Identification;
    const edf = isEdf ? readHeader(bytes) : null;

    if (edf?.size.verdict === "reject") {
      states.rejected.push({ ...scanned, reason: edf.size.reason });
    } else {
      states.ready.push({
        ...scanned,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        edf,
      });
    }
  }

  sorted.set(files, states);

  return states;
}

/** Returns a predicate that tells whether a scanned file is in `night`'s DATALOG folder. */
export const inNight =
  (night: Temporal.PlainDate) =>
  (file: ScannedFile): boolean =>
    file.night?.equals(night) === true;

/** Returns the ready BRP and PLD files in `night`'s DATALOG folder as `SegmentFile`s. */
export const segmentFiles = (
  files: readonly CpapFile[],
  night: Temporal.PlainDate,
): SegmentFile[] => fileStates(files).ready.filter(inNight(night)).filter(isSegmentFile);

/** Returns the ready EVE files in `night`'s DATALOG folder as `EveFile`s. */
const eveFiles = (files: readonly CpapFile[], night: Temporal.PlainDate): EveFile[] =>
  fileStates(files).ready.filter(inNight(night)).filter(isEveFile);

/** Returns `files` after flipping the low bit of the byte at `offset` in the file at `path`. */
export const flipByte = (files: readonly CpapFile[], path: string, offset: number): CpapFile[] =>
  files.map((file) => {
    if (file.path !== path) {
      return file;
    }

    const bytes = file.bytes.slice();

    bytes[offset] = (bytes[offset] ?? 0) ^ 0x01;

    return { ...file, bytes };
  });

/** Reads the folder's STR.edf the way ingest does, and returns the days the machine was used. */
export function usedDays(files: readonly CpapFile[]): UsedStrDay[] {
  const bytes = files.find(({ path }) => path === "STR.edf")?.bytes ?? new Uint8Array();

  return readStr(bytes).days.flatMap((day) => (day.used ? [day] : []));
}

/**
 * Builds the `name` edge case for `EventScorer.score`. The returned object contains:
 *
 * - `input`: the case's first imported night.
 * - `files`: the case's CPAP data folder.
 * - `rows`: the expected derived rows.
 */
export function caseNight(name: EdgeCaseName) {
  const { nights, zone } = generateSyntheticNights({ seed: 7, nights: 0, cases: [name] });
  const { files, rows } = synthesize(nights, zone, {
    patient: Patient.Child,
    arrivedAt: CTIME,
  });
  const day = usedDays(files).find((used) =>
    rows.nights.some(({ night: n, arrived_at }) => arrived_at !== null && n.equals(used.day)),
  );

  if (day === undefined) {
    throw new Error("expected an imported night");
  }

  const planned = planSegments({ night: day.day, zone, day, files: segmentFiles(files, day.day) });
  const input = {
    night: day.day,
    zone,
    day,
    files: eveFiles(files, day.day),
    sessions: planned,
  };

  return { input, files, rows };
}

/** Returns `files` with `edit` applied to the bytes of every EVE file. */
export const editEve = (
  files: readonly CpapFile[],
  edit: (bytes: Uint8Array) => Uint8Array,
): CpapFile[] =>
  files.map((f) => (f.path.endsWith("_EVE.edf") ? { ...f, bytes: edit(f.bytes) } : f));

/**
 * Writes `files` to a new temporary folder and returns the folder's path. Vitest removes the folder
 * when the test finishes.
 */
export async function writeFolder(files: readonly CpapFile[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "airway-cpap-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });

  for (const { path, bytes } of files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), bytes);
  }

  return root;
}

/**
 * Returns `testCore(overrides)` with `cpapDataPath` set to `root` and a `CpapFolder` that reads
 * `root`.
 */
export function folderCore(root: string, overrides: Partial<TestCore> = {}): TestCore {
  const core = testCore(overrides);

  return {
    ...core,
    config: { ...core.config, cpapDataPath: root },
    folder: new CpapFolder(root),
  };
}

type FolderReader = Pick<TestCore, "config" | "logger" | "folder">;

/**
 * Calls `createNightComputation`, as a worker thread does, and returns a `NightComputation` that
 * reads `core`'s folder.
 */
export const computationFor = (core: FolderReader): NightComputation =>
  createNightComputation(core.folder, core.config, core.logger);

/** Returns an `EventScorer` that reads `core`'s folder. */
export const eventScorer = (core: FolderReader): EventScorer =>
  new EventScorer(core.config, new EdfFiles(core.folder, core.logger), core.logger);

/** Returns a `SampleReader` that reads `core`'s folder. */
export const sampleReader = (core: FolderReader): SampleReader =>
  new SampleReader(new EdfFiles(core.folder, core.logger));

/** Returns a `BreathReader` that reads `core`'s folder. */
export const breathReader = (core: FolderReader): BreathReader =>
  new BreathReader(new EdfFiles(core.folder, core.logger));

/**
 * Returns a function that tests pass to `IngestModule` as `startThreads`. The function returns a
 * `WorkerThreads` whose `run` handles each message in the test's thread. `run` computes the nights
 * and inspects the files of `core`'s folder with the same classes that a worker thread builds. If
 * `fails` returns true for a night, `run` returns a `NightFailed`.
 */
export function inThread(
  core: FolderReader,
  fails: (night: Temporal.PlainDate) => boolean = () => false,
): () => WorkerThreads {
  const computation = computationFor(core);
  const inspector = new FileInspector(core.folder, core.logger);

  return () => ({
    run: async (message) => {
      if (message.kind === "warm_up") {
        return "ready";
      }

      if (message.kind === "inspect") {
        return (await inspector.inspect(message.requests)).map(encodeInspection);
      }

      const task = transformer.deserialize<NightFiles>(message.task);

      try {
        if (fails(task.night)) {
          throw new Error("synthetic failure");
        }

        const night = await computation.compute(task);

        return encodeNight({ kind: "computed", night }).wire;
      } catch (error) {
        return toNightFailed(error);
      }
    },
    destroy: async () => {
      await Promise.resolve();
    },
  });
}

/**
 * Pairs a test core that reads a synthetic folder with the `startThreads` function that `inThread`
 * returns for that core.
 */
export type FolderImport = { core: TestCore; startThreads: () => WorkerThreads };

/**
 * Writes `files` to a new folder and returns a `FolderImport` for that folder. The core's clock runs
 * 3 minutes ahead of the system clock, so every file has already passed the 2-minute wait. A night
 * for which `fails` returns true fails to compute.
 */
export async function folderImport(
  files: readonly CpapFile[],
  fails: (night: Temporal.PlainDate) => boolean = () => false,
): Promise<FolderImport> {
  const core = folderCore(await writeFolder(files), {
    clock: () => Temporal.Now.instant().add({ minutes: 3 }),
  });

  return { core, startThreads: inThread(core, fails) };
}

/**
 * Returns a copy of `folder` whose threads call `act`, and wait for it to finish, before they compute
 * each night.
 */
export function beforeEachNight(folder: FolderImport, act: () => Promise<void>): FolderImport {
  return {
    ...folder,
    startThreads: () => {
      const threads = folder.startThreads();

      return {
        ...threads,
        run: async (message) => {
          if (message.kind === "night") {
            await act();
          }

          return await threads.run(message);
        },
      };
    },
  };
}

/**
 * Returns `file` with the recording field's Startdate moved to another day, so `readHeader` reports a
 * `startdate_mismatch`.
 */
export function withStartdateMismatch(file: CpapFile): CpapFile {
  const bytes = file.bytes.slice();
  // The recording field starts at byte 88.
  const recording = new TextDecoder().decode(bytes.subarray(88, 168));
  const changed = recording.replace(
    /Startdate (\d{2})/v,
    (_, day: string) => `Startdate ${day === "01" ? "02" : "01"}`,
  );
  bytes.set(new TextEncoder().encode(changed), 88);

  return { ...file, bytes };
}

/** Pairs a logger with the parsed JSON of each line it has written. */
type CapturedLogs = { logger: Logger; lines: Record<string, unknown>[] };

const logLine = z.record(z.string(), z.unknown());

export function capturingLogger(): CapturedLogs {
  const lines: Record<string, unknown>[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(logLine.parse(JSON.parse(chunk.toString())));
      done();
    },
  });

  return { logger: createLogger(LogLevel.Info, sink), lines };
}

/** Holds a synthetic folder's planned nights, its files, and the rows that `synthesize` returns. */
type SynthesizedNights = { planned: PlannedNight[]; files: CpapFile[]; rows: DerivedRows };

/**
 * Synthesizes `nights` plain nights from seed 7, followed by the `cases` edge cases, and plans the
 * segments of each night that `synthesize` expects ingest to import.
 */
export function synthesizedNights(cases: readonly EdgeCaseName[], nights = 0): SynthesizedNights {
  const model = generateSyntheticNights({ seed: 7, nights, cases });
  const { files, rows } = synthesize(model.nights, model.zone, {
    patient: Patient.Child,
    arrivedAt: CTIME,
  });
  const planned = usedDays(files).flatMap((day): PlannedNight[] =>
    rows.nights.some(({ night, arrived_at }) => arrived_at !== null && night.equals(day.day))
      ? [
          {
            night: day.day,
            zone: model.zone,
            segments: planSegments({
              night: day.day,
              zone: model.zone,
              day,
              files: segmentFiles(files, day.day),
            }).segments,
          },
        ]
      : [],
  );

  return { planned, files, rows };
}

/** Returns a `NightFiles` for each night that `synthesize` expects ingest to import. */
export function nightTasks({ planned, files }: SynthesizedNights): NightFiles[] {
  const [first] = planned;
  const { days } = readStr(files.find(({ path }) => path === "STR.edf")?.bytes ?? new Uint8Array());

  return first === undefined
    ? []
    : planTasks(
        planned.map(({ night }) => night),
        fileStates(files),
        days,
        first.zone,
      ).tasks;
}

/** Returns the DATALOG folder name for the earliest night in `derived.nights`. Throws when derived has no nights. */
export async function firstNightFolder(databaseUrl: string): Promise<string> {
  const rows = await withClient(
    databaseUrl,
    async (client) =>
      (
        await client.query<{ night: string }>(
          "select to_char(night, 'YYYYMMDD') as night from derived.nights order by night limit 1",
        )
      ).rows,
  );
  const night = rows[0]?.night;

  if (night === undefined) {
    throw new Error("derived.nights is empty");
  }

  return night;
}
