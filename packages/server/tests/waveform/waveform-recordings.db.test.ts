import { createHash } from "node:crypto";
import { setTimeout } from "node:timers/promises";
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
import { ReadFailed } from "../../src/cpap-folder.ts";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryRunner } from "../../src/db/run.ts";
import { WaveformService } from "../../src/waveform/waveform-service.ts";
import { testCore } from "../support/core.ts";
import { capturingLogger, folderCore, writeFolder } from "../support/cpap-folder.ts";

const ZONE = testCore().config.timeZone;
const { nights } = syntheticNights({
  seed: 31,
  nights: 2,
  start: Temporal.PlainDate.from("2030-01-07"),
  zone: ZONE,
});
const { files, rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
});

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

function runnerOn(databaseUrl: string): QueryRunner {
  pools ??= createPools({ databaseUrl, readDatabaseUrl: databaseUrl }, logger);

  return new QueryRunner(pools.api, "api", logger);
}

type Read = {
  root: string;
  service: WaveformService;
  signal: AbortSignal;
  lines: Record<string, unknown>[];
};

/**
 * Writes the synthetic folder for this test and returns a service that reads from it. `lines`
 * contains each line that the service logs.
 */
async function reader(databaseUrl: string): Promise<Read> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
  });
  await loading;

  const root = await writeFolder(files);
  const { folder, config } = folderCore(root);
  const { logger: captured, lines } = capturingLogger();
  const service = new WaveformService(runnerOn(databaseUrl), folder, config, captured);

  return { root, service, signal: new AbortController().signal, lines };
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

    const recordings = await service.recordings({ night: NIGHT }, null, signal);
    const read = recordings.kind === "changed" ? recordings.files : [];

    expect(RECORDED.length).toBeGreaterThanOrEqual(2);
    // oxlint-disable-next-line typescript/no-unsafe-assignment -- Vitest types matchers as any
    expect(recordings).toMatchObject({ version: expect.stringMatching(/^[0-9a-f]{64}$/v) });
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
    const first = await service.recordings({ night: NIGHT }, null, signal);
    const version = first.kind === "changed" ? first.version : null;

    await rm(join(root, "DATALOG"), { recursive: true });

    expect(await service.recordings({ night: NIGHT }, version, signal)).toEqual({
      kind: "unchanged",
      version,
    });
  });

  test("returns file_changed for a file that grew after the import, and logs its path", async ({
    databaseUrl,
  }) => {
    const { root, service, signal, lines } = await reader(databaseUrl);
    const path = RECORDED.at(-1)?.path ?? "";

    await appendFile(join(root, path), new Uint8Array(3002));

    expect(await service.recordings({ night: NIGHT }, null, signal)).toEqual({
      kind: "file_changed",
      path,
    });
    expect(lines).toMatchObject([
      { level: "warn", module: "WaveformService", night: NIGHT.toString(), path },
    ]);
  });

  test("returns file_changed for the first file and logs once when every file is gone", async ({
    databaseUrl,
  }) => {
    const { root, service, signal, lines } = await reader(databaseUrl);
    const path = RECORDED[0]?.path ?? "";

    await rm(join(root, "DATALOG"), { recursive: true });

    expect(await service.recordings({ night: NIGHT }, null, signal)).toEqual({
      kind: "file_changed",
      path,
    });
    expect(lines).toHaveLength(1);
  });

  test("waits for the other reads to settle, then throws ReadFailed for a file that can't be read", async ({
    databaseUrl,
  }) => {
    const { signal } = await reader(databaseUrl);
    const slow = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
    const failed = Promise.withResolvers<null>();
    // The first file's read fails immediately, and the other reads wait for `slow`.
    const folder = {
      read: async (path: string) => {
        if (path !== RECORDED[0]?.path) {
          return await slow.promise;
        }

        failed.resolve(null);

        throw new ReadFailed(path, { cause: new Error("the disk failed") });
      },
    };
    const service = new WaveformService(runnerOn(databaseUrl), folder, testCore().config, logger);
    let settled = false;

    const recordings = service.recordings({ night: NIGHT }, null, signal).finally(() => {
      settled = true;
    });
    const failure = expect(recordings).rejects.toBeInstanceOf(ReadFailed);
    await failed.promise;
    // Gives `recordings` time to reject, in case it doesn't wait for the other reads.
    await setTimeout(50);

    expect(settled).toBe(false);
    slow.resolve(new Uint8Array());
    await failure;
  });

  test("returns not_found for a night that has no data", async ({ databaseUrl }) => {
    const { service, signal } = await reader(databaseUrl);
    const night = Temporal.PlainDate.from("2031-06-01");

    expect(await service.recordings({ night }, null, signal)).toEqual({
      kind: "not_found",
    });
  });
});
