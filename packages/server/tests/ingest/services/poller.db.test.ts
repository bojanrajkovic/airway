import { rm } from "node:fs/promises";
import type pg from "pg";
import {
  DERIVED_VERSION,
  buildDerivedIndexes,
  buildDerivedKeys,
  buildDerivedTables,
} from "@airway/derived/ddl";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { testDb } from "../../support/core.ts";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { withAdvisoryLock } from "../../../src/db/lock.ts";
import { DERIVED_SCHEMA_HASH } from "../../../src/ingest/tables/meta.ts";
import { LOCK_RETRY_INTERVAL, POLL_INTERVAL, Poller } from "../../../src/ingest/services/poller.ts";
import { RebuildRefused } from "../../../src/ingest/services/rebuild.ts";
import { IngestLoop } from "../../../src/ingest/services/ingest-loop.ts";
import { IngestModule } from "../../../src/ingest/module.ts";
import { IngestWorkers } from "../../../src/ingest/workers/pool.ts";
import {
  capturingLogger,
  firstNightFolder,
  folderImport,
  syntheticFolder,
  type FolderImport,
} from "../../support/cpap-folder.ts";
import { testPoller } from "../../support/ingest.ts";

const { spans, metricReader } = inMemoryTelemetry();

// The tests in this file share one database, so each test drops and recreates the `derived` schema and
// inserts the meta row that a rebuild writes.
const FRESH = `drop schema if exists card cascade; drop schema if exists derived cascade; ${buildDerivedTables("derived")} ${buildDerivedIndexes("derived")} ${buildDerivedKeys("derived")}
insert into derived.meta (derived_version, schema_hash, built_at) values (${String(DERIVED_VERSION)}, '${DERIVED_SCHEMA_HASH}', now());`;
const START = Temporal.Instant.from("2030-03-01T12:00:00Z");

beforeEach(() => {
  spans.reset();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Pairs a synthetic folder's import with the write pool. The import's core has a clock that returns
 * the instant that `setNow` last set. `clockReads` returns how many times the clock was called. A
 * poll reads the clock before its first await, so the count goes up as soon as a poll starts.
 */
type Polling = {
  folder: FolderImport;
  write: pg.Pool;
  setNow: (instant: Temporal.Instant) => void;
  clockReads: () => number;
};

async function polling(
  databaseUrl: string,
  nights: number,
  fails: (night: Temporal.PlainDate) => boolean = () => false,
): Promise<Polling> {
  await withClient(databaseUrl, async (client) => {
    await client.query(FRESH);
  });

  let now = START;
  let reads = 0;
  const base = await folderImport(syntheticFolder(nights), fails);
  const db = testDb(databaseUrl, { connectionTimeoutMillis: 0 });
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return {
    folder: {
      ...base,
      core: {
        ...base.core,
        clock: () => {
          reads += 1;

          return now;
        },
      },
    },
    write: db.write.pool,
    setNow: (instant) => {
      now = instant;
    },
    clockReads: () => reads,
  };
}

// A poll or a rebuild does real database work, which can outlast vi.waitFor's default of 1 second
// on a busy CI runner.
const SLOW_RUNNER = { timeout: 10_000 };

const pollSpans = (): ReadableSpan[] =>
  spans.getFinishedSpans().filter(({ name }) => name === "Poller.poll");

/** Fires the next poll's timer and waits until that poll's span has ended. */
async function nextPoll(after: Temporal.Duration): Promise<void> {
  const before = pollSpans().length;
  await vi.advanceTimersByTimeAsync(after.total("milliseconds"));
  await vi.waitFor(() => {
    expect(pollSpans()).toHaveLength(before + 1);
  }, SLOW_RUNNER);
}

const lastOutcome = (): unknown => pollSpans().at(-1)?.attributes["airway.ingest.poll.outcome"];

/** Returns the `airway.ingest.last_success` values recorded since the last collect. */
async function lastSuccess(): Promise<number[]> {
  const { resourceMetrics } = await metricReader.collect();

  return resourceMetrics.scopeMetrics
    .flatMap(({ metrics }) => metrics)
    .filter(({ descriptor }) => descriptor.name === "airway.ingest.last_success")
    .flatMap(({ dataPoints }) => dataPoints.map(({ value }) => Number(value)));
}

async function count(databaseUrl: string, table: string): Promise<number> {
  return await withClient(databaseUrl, async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from derived.${table}`,
    );

    return rows[0]?.n ?? 0;
  });
}

test("waits 2 minutes on new files, imports them on the next poll, and stops when disposed", async ({
  databaseUrl,
}) => {
  const { folder, write, setNow, clockReads } = await polling(databaseUrl, 2);
  await lastSuccess();

  const ingest = new IngestModule(folder.core, write, folder.startThreads).loop;
  ingest.start();
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  const waiting = pollSpans()[0];
  const waitingImport = spans
    .getFinishedSpans()
    .find(
      ({ name, parentSpanContext }) =>
        name === "Importer.importFolder" &&
        parentSpanContext?.spanId === waiting?.spanContext().spanId,
    );

  expect(lastOutcome()).toBe("waiting");
  expect(waitingImport?.attributes["airway.ingest.nights_planned"]).toBe(0);
  expect(await count(databaseUrl, "nights")).toBe(0);
  expect(await lastSuccess()).toEqual([]);

  setNow(START.add(POLL_INTERVAL));
  await nextPoll(POLL_INTERVAL);

  expect(lastOutcome()).toBe("ok");
  expect(await count(databaseUrl, "nights")).toBe(2);
  expect(await lastSuccess()).toEqual([START.add(POLL_INTERVAL).epochMilliseconds / 1000]);

  // Fires the third poll's timer and disposes ingest while that poll runs.
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds"));
  await ingest[Symbol.asyncDispose]();

  // By the third poll, every ready file is already imported, so that poll's outcome is `ok`.
  expect(pollSpans()).toHaveLength(3);
  expect(lastOutcome()).toBe("ok");

  const reads = clockReads();
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds") * 2);

  expect(clockReads()).toBe(reads);
});

test("nests the import's scan and readiness spans under the poll span", async ({ databaseUrl }) => {
  const { folder, write } = await polling(databaseUrl, 1);

  const ingest = new IngestModule(folder.core, write, folder.startThreads).loop;
  ingest.start();
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await ingest[Symbol.asyncDispose]();

  const finished = spans.getFinishedSpans();
  const byId = new Map(finished.map((span) => [span.spanContext().spanId, span]));
  const pollOf = (name: string): ReadableSpan | undefined => {
    let span = finished.find((candidate) => candidate.name === name);

    while (span !== undefined && span.name !== "Poller.poll") {
      span = byId.get(span.parentSpanContext?.spanId ?? "");
    }

    return span;
  };

  for (const name of ["Importer.importFolder", "FolderScanner.scan", "FileVersions.check"]) {
    expect(pollOf(name), name).toBe(pollSpans()[0]);
  }
});

test("returns `failed` and sets the status of the poll, import, and night spans to error when every night fails, then records last_success when a later poll imports the nights", async ({
  databaseUrl,
}) => {
  let failing = true;
  const { folder, write, setNow } = await polling(databaseUrl, 2, () => failing);
  await lastSuccess();

  const ingest = new IngestModule(folder.core, write, folder.startThreads).loop;
  ingest.start();
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await lastSuccess();
  setNow(START.add(POLL_INTERVAL));
  await nextPoll(POLL_INTERVAL);

  const failed = spans
    .getFinishedSpans()
    .filter(({ status }) => status.code === SpanStatusCode.ERROR)
    .map(({ name, attributes }) => [name, attributes["error.type"]]);

  expect(lastOutcome()).toBe("failed");
  expect(failed).toEqual([
    ["IngestWorkers.compute", "Error"],
    ["IngestWorkers.compute", "Error"],
    ["Importer.importFolder", "nights_failed"],
    ["Poller.poll", "nights_failed"],
  ]);
  expect(await lastSuccess()).toEqual([]);

  failing = false;
  await nextPoll(POLL_INTERVAL);
  await ingest[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("ok");
  expect(pollSpans().at(-1)?.status.code).toBe(SpanStatusCode.UNSET);
  expect(await count(databaseUrl, "nights")).toBe(2);
  expect(await lastSuccess()).toHaveLength(1);
});

test("returns `skipped`, leaves the span status unset, and records no last_success while another session holds the lock, then polls again 10 seconds later", async ({
  databaseUrl,
}) => {
  const { folder, write } = await polling(databaseUrl, 1);
  await lastSuccess();
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const holding = withAdvisoryLock(write, { kind: "try" }, async () => {
    held.resolve(undefined);
    await released.promise;
  });
  await held.promise;

  const ingest = new IngestModule(folder.core, write, folder.startThreads).loop;
  ingest.start();
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  released.resolve(undefined);
  await holding;

  expect(lastOutcome()).toBe("skipped");
  expect(pollSpans()[0]?.status.code).not.toBe(SpanStatusCode.ERROR);
  expect(await lastSuccess()).toEqual([]);

  await nextPoll(LOCK_RETRY_INTERVAL);
  await ingest[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("waiting");
});

test("returns version_mismatch and leaves files and last_success empty when derived.meta stores another version", async ({
  databaseUrl,
}) => {
  const { folder, write } = await polling(databaseUrl, 1);
  await withClient(databaseUrl, async (client) => {
    await client.query("update derived.meta set derived_version = $1", [DERIVED_VERSION + 1]);
  });
  await lastSuccess();

  // Calls poll() directly, because ingest's starting phase rebuilds a derived of another version.
  await testPoller(folder, write).poll();

  expect(lastOutcome()).toBe("version_mismatch");
  expect(await count(databaseUrl, "files")).toBe(0);
  expect(await lastSuccess()).toEqual([]);
});

test("returns derived_empty, stops polling, and sets ingest's status to rebuilding when derived.meta has no row", async ({
  databaseUrl,
}) => {
  const { folder, write } = await polling(databaseUrl, 1);
  await withClient(databaseUrl, async (client) => {
    await client.query("truncate derived.meta");
  });
  // The first rebuild succeeds without writing, so ingest polls the empty derived. The second
  // rebuild waits until the test releases it, so ingest stays in rebuilding.
  const release = Promise.withResolvers<undefined>();
  const { rebuilder } = new IngestModule(folder.core, write, folder.startThreads);
  vi.spyOn(rebuilder, "run")
    .mockResolvedValueOnce({ planned: 0, committed: 0, failed: [], nightsBeforeStr: 0 })
    .mockImplementation(async () => {
      await release.promise;

      throw new RebuildRefused({ kind: "lock_unavailable" });
    });

  const ingest = new IngestLoop(folder.core.logger, write, rebuilder, testPoller(folder, write));
  ingest.start();
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await vi.waitFor(() => {
    expect(ingest.getStatus()).toEqual({ kind: "rebuilding" });
  }, SLOW_RUNNER);
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds") * 2);
  release.resolve(undefined);
  await ingest[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("derived_empty");
  expect(pollSpans()).toHaveLength(1);
  expect(await count(databaseUrl, "files")).toBe(0);
});

test("returns `error`, sets the span's status to error, and logs the error once when a step throws", async ({
  databaseUrl,
}) => {
  const { folder, write } = await polling(databaseUrl, 1);
  const { logger, lines } = capturingLogger();
  const core = { ...folder.core, logger };
  await rm(core.config.cpapDataPath, { recursive: true });

  const outcome = await testPoller({ ...folder, core }, write).poll();

  expect(outcome).toEqual({ kind: "error" });
  expect(lastOutcome()).toBe("failed");
  expect(pollSpans()[0]?.status.code).toBe(SpanStatusCode.ERROR);
  expect(pollSpans()[0]?.attributes["error.type"]).toBe("read_failed");
  expect(lines).toMatchObject([
    {
      level: "warn",
      msg: "poll failed",
      poll: 1,
      err: { kind: "read_failed", path: ".", cause: { code: "ENOENT" } },
    },
  ]);
});

/**
 * A `Polling` whose derived schema is already built, with a `Poller` that hasn't polled yet.
 * `rebuild` runs another rebuild.
 */
type Rebuilt = Polling & { poller: Poller; rebuild: () => Promise<void> };

/** Calls `polling` and runs one rebuild, which imports every night for which `fails` returns false. */
async function rebuilt(...args: Parameters<typeof polling>): Promise<Rebuilt> {
  const base = await polling(...args);
  const { core, startThreads } = base.folder;
  const { importer, rebuilder } = new IngestModule(core, base.write, startThreads);
  const rebuild = async (): Promise<void> => {
    await rebuilder.run({
      allowDroppedNights: false,
      lockTimeout: Temporal.Duration.from({ seconds: 5 }),
    });
  };

  await rebuild();

  return { ...base, poller: new Poller(core.logger, core.clock, base.write, importer), rebuild };
}

test("imports a night that failed during a rebuild between two polls", async ({ databaseUrl }) => {
  let failing: string | null = null;
  const { poller, rebuild } = await rebuilt(
    databaseUrl,
    2,
    (night) => night.toString().replaceAll("-", "") === failing,
  );

  // This poll adds every imported file to the poller's `seen` map.
  await poller.poll();
  failing = await firstNightFolder(databaseUrl);
  await rebuild();
  failing = null;

  expect(await count(databaseUrl, "nights where has_details")).toBe(1);

  await poller.poll();

  expect(lastOutcome()).toBe("ok");
  expect(await count(databaseUrl, "nights where has_details")).toBe(2);
});

test("recomputes every period's percentiles on a poller's first poll, and skips the recompute on an idle second poll", async ({
  databaseUrl,
}) => {
  const { poller, write } = await rebuilt(databaseUrl, 2);
  const filled = await count(databaseUrl, "period_percentiles");
  await write.query("delete from derived.period_percentiles");

  await poller.poll();

  expect(filled).toBeGreaterThan(0);
  expect(await count(databaseUrl, "period_percentiles")).toBe(filled);

  await write.query("delete from derived.period_percentiles");
  await poller.poll();

  expect(lastOutcome()).toBe("ok");
  expect(await count(databaseUrl, "period_percentiles")).toBe(0);
});

test("recomputes every period's percentiles on the poll after a failed recompute, without importing the night again", async ({
  databaseUrl,
}) => {
  const { poller, write } = await rebuilt(databaseUrl, 2);
  const filled = await count(databaseUrl, "period_percentiles");
  await poller.poll();

  // Deleting one night's `files` rows makes the next poll import that night. Renaming
  // `period_percentiles` makes the poll's recompute fail.
  await write.query(
    "delete from derived.files where night = (select min(night) from derived.nights)",
  );
  await write.query("alter table derived.period_percentiles rename to hidden");
  using compute = vi.spyOn(IngestWorkers.prototype, "compute");
  await poller.poll();
  await write.query("alter table derived.hidden rename to period_percentiles");
  await write.query("delete from derived.period_percentiles");

  expect(lastOutcome()).toBe("failed");
  expect(compute).toHaveBeenCalledTimes(1);

  await poller.poll();

  expect(lastOutcome()).toBe("ok");
  expect(compute).toHaveBeenCalledTimes(1);
  expect(await count(databaseUrl, "period_percentiles")).toBe(filled);
});
