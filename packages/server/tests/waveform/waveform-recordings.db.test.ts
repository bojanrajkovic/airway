import { createHash } from "node:crypto";
import { appendFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { FileKind } from "@airway/contract/derived/values";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryRunner } from "../../src/db/run.ts";
import { WaveformService } from "../../src/waveform/waveform-service.ts";
import { testCore } from "../support/core.ts";
import { folderCore, writeFolder } from "../support/cpap-folder.ts";

const ZONE = testCore().config.timeZone;
const { nights } = syntheticNights({
  seed: 31,
  nights: 2,
  start: Temporal.PlainDate.from("2030-01-07"),
  zone: ZONE,
})._unsafeUnwrap();
const { files, rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
})._unsafeUnwrap();

const NIGHT = rows.nights[0]?.night ?? Temporal.PlainDate.from("2030-01-07");
// The night's BRP and PLD files that hold a segment's data, in path order.
const RECORDED = rows.files
  .filter(
    ({ kind, night, segment }) =>
      (kind === FileKind.Brp || kind === FileKind.Pld) &&
      night?.equals(NIGHT) === true &&
      segment !== null,
  )
  .toSorted((a, b) => (a.path < b.path ? -1 : 1));

const logger = pino({ level: "silent" });
let pools: Pools | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

type Read = { root: string; service: WaveformService; signal: AbortSignal };

/** Writes the synthetic folder for this test and returns a service that reads from it. */
async function reader(databaseUrl: string): Promise<Read> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
  });
  await loading;
  pools ??= createPools({ databaseUrl, readDatabaseUrl: databaseUrl }, logger);

  const root = await writeFolder(files);
  const { folder, config } = folderCore(root);
  const service = new WaveformService(
    new QueryRunner(pools.api, "api", logger),
    folder,
    config,
    logger,
  );

  return { root, service, signal: new AbortController().signal };
}

afterAll(async () => {
  await pools?.[Symbol.asyncDispose]();
});

// Loading the nights can take longer than Vitest's default timeout.
describe("WaveformService.recordings", { timeout: 30_000 }, () => {
  test("returns the bytes of each BRP and PLD file of the night, in path order", async ({
    databaseUrl,
  }) => {
    const { service, signal } = await reader(databaseUrl);

    const recordings = (await service.recordings({ night: NIGHT }, null, signal))._unsafeUnwrap();
    const read = recordings.kind === "changed" ? recordings.files : [];

    expect(RECORDED.length).toBeGreaterThanOrEqual(2);
    expect(recordings.version).toMatch(/^[0-9a-f]{64}$/v);
    expect(
      read.map(({ kind, name, bytes }) => ({
        kind,
        name,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      })),
    ).toEqual(RECORDED.map(({ path, kind, sha256 }) => ({ kind, name: basename(path), sha256 })));
  });

  test("returns unchanged when the caller knows the version, before it reads any file", async ({
    databaseUrl,
  }) => {
    const { root, service, signal } = await reader(databaseUrl);
    const { version } = (await service.recordings({ night: NIGHT }, null, signal))._unsafeUnwrap();

    await rm(join(root, "DATALOG"), { recursive: true });

    expect((await service.recordings({ night: NIGHT }, version, signal))._unsafeUnwrap()).toEqual({
      kind: "unchanged",
      version,
    });
  });

  test("returns file_changed for a file that grew after the import", async ({ databaseUrl }) => {
    const { root, service, signal } = await reader(databaseUrl);
    const path = RECORDED[0]?.path ?? "";

    await appendFile(join(root, path), new Uint8Array(3002));

    expect((await service.recordings({ night: NIGHT }, null, signal))._unsafeUnwrapErr()).toEqual({
      kind: "file_changed",
      path,
    });
  });

  test("returns file_changed for a file that is gone", async ({ databaseUrl }) => {
    const { root, service, signal } = await reader(databaseUrl);
    const path = RECORDED.at(-1)?.path ?? "";

    await rm(join(root, path));

    expect((await service.recordings({ night: NIGHT }, null, signal))._unsafeUnwrapErr()).toEqual({
      kind: "file_changed",
      path,
    });
  });

  test("returns not_found for a night that has no data", async ({ databaseUrl }) => {
    const { service, signal } = await reader(databaseUrl);
    const night = Temporal.PlainDate.from("2031-06-01");

    expect((await service.recordings({ night }, null, signal))._unsafeUnwrapErr()).toEqual({
      kind: "not_found",
    });
  });
});
