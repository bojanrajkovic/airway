import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { okAsync, ResultAsync } from "neverthrow";
import { poolsForFakeTimers } from "../../support/context.ts";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import {
  DERIVED_VERSION,
  derivedIndexes,
  derivedKeys,
  derivedTables,
} from "@airway/contract/derived/ddl";
import { test, withClient } from "@airway/testing/postgres";
import { withAdvisoryLock } from "../../../src/db/lock.ts";
import { DERIVED_SCHEMA_HASH } from "../../../src/ingest/tables/meta.ts";
import {
  LOCK_RETRY_INTERVAL,
  POLL_INTERVAL,
  startPoller,
} from "../../../src/ingest/services/poller.ts";
import type { AppContext } from "../../../src/runtime/context.ts";
import { importContext, syntheticFolder } from "../../support/cpap-folder.ts";
import { testIngest } from "../../support/ingest.ts";

const { spans, metricReader } = inMemoryTelemetry();

// The tests in this file share one database, so each test drops and recreates the `derived` schema and
// inserts the meta row that a rebuild writes.
const FRESH = `drop schema if exists derived cascade; ${derivedTables("derived")} ${derivedIndexes("derived")} ${derivedKeys("derived")}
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
 * Bundles a context whose clock returns the instant that `setNow` last set. `clockReads` returns how
 * many times the clock was called. A poll reads the clock before its first await, so the count goes
 * up as soon as a poll starts.
 */
type Polling = {
  ctx: AppContext;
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
  const base = await importContext(syntheticFolder(nights), fails);
  const db = poolsForFakeTimers(databaseUrl);
  onTestFinished(async () => {
    await db[Symbol.asyncDispose]();
  });

  return {
    ctx: {
      ...base,
      db,
      clock: () => {
        reads += 1;

        return now;
      },
    },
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
  spans.getFinishedSpans().filter(({ name }) => name === "ingest.poll");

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
  const { ctx, setNow, clockReads } = await polling(databaseUrl, 2);
  await lastSuccess();

  const poller = startPoller(ctx, testIngest(ctx, ctx.db.write.pool).importer, {
    onDerivedEmpty: () => undefined,
  });
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  const waiting = pollSpans()[0];
  const waitingImport = spans
    .getFinishedSpans()
    .find(
      ({ name, parentSpanContext }) =>
        name === "Importer.importPass" &&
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

  // Fires the third poll's timer and disposes the poller while that poll runs.
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds"));
  await poller[Symbol.asyncDispose]();

  // By the third poll, every ready file is already imported, so that poll's outcome is `ok`.
  expect(pollSpans()).toHaveLength(3);
  expect(lastOutcome()).toBe("ok");

  const reads = clockReads();
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds") * 2);

  expect(clockReads()).toBe(reads);
});

test("nests the import's scan and readiness spans under the poll span", async ({ databaseUrl }) => {
  const { ctx } = await polling(databaseUrl, 1);

  const poller = startPoller(ctx, testIngest(ctx, ctx.db.write.pool).importer, {
    onDerivedEmpty: () => undefined,
  });
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await poller[Symbol.asyncDispose]();

  const finished = spans.getFinishedSpans();
  const byId = new Map(finished.map((span) => [span.spanContext().spanId, span]));
  const pollOf = (name: string): ReadableSpan | undefined => {
    let span = finished.find((candidate) => candidate.name === name);

    while (span !== undefined && span.name !== "ingest.poll") {
      span = byId.get(span.parentSpanContext?.spanId ?? "");
    }

    return span;
  };

  for (const name of ["Importer.importPass", "FolderScanner.scan", "FileVersions.check"]) {
    expect(pollOf(name), name).toBe(pollSpans()[0]);
  }
});

test("returns `failed` while nights fail to import, and records last_success once they import on a later poll", async ({
  databaseUrl,
}) => {
  let failing = true;
  const { ctx, setNow } = await polling(databaseUrl, 2, () => failing);
  await lastSuccess();

  const poller = startPoller(ctx, testIngest(ctx, ctx.db.write.pool).importer, {
    onDerivedEmpty: () => undefined,
  });
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await lastSuccess();
  setNow(START.add(POLL_INTERVAL));
  await nextPoll(POLL_INTERVAL);

  expect(lastOutcome()).toBe("failed");
  expect(await lastSuccess()).toEqual([]);

  failing = false;
  await nextPoll(POLL_INTERVAL);
  await poller[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("ok");
  expect(await count(databaseUrl, "nights")).toBe(2);
  expect(await lastSuccess()).toHaveLength(1);
});

test("returns `skipped`, leaves the span status unset, and records no last_success while another session holds the lock, then polls again 10 seconds later", async ({
  databaseUrl,
}) => {
  const { ctx } = await polling(databaseUrl, 1);
  await lastSuccess();
  const held = Promise.withResolvers<undefined>();
  const released = Promise.withResolvers<undefined>();
  const holding = withAdvisoryLock(ctx.db.write.pool, { kind: "try" }, () => {
    held.resolve(undefined);

    return ResultAsync.fromSafePromise(released.promise).andThen(() => okAsync(undefined));
  });
  await held.promise;

  const poller = startPoller(ctx, testIngest(ctx, ctx.db.write.pool).importer, {
    onDerivedEmpty: () => undefined,
  });
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  released.resolve(undefined);
  await holding;

  expect(lastOutcome()).toBe("skipped");
  expect(pollSpans()[0]?.status.code).not.toBe(SpanStatusCode.ERROR);
  expect(await lastSuccess()).toEqual([]);

  await nextPoll(LOCK_RETRY_INTERVAL);
  await poller[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("waiting");
});

test("returns version_mismatch and leaves files and last_success empty when derived.meta stores another version", async ({
  databaseUrl,
}) => {
  const { ctx } = await polling(databaseUrl, 1);
  await withClient(databaseUrl, async (client) => {
    await client.query("update derived.meta set derived_version = $1", [DERIVED_VERSION + 1]);
  });
  await lastSuccess();

  const poller = startPoller(ctx, testIngest(ctx, ctx.db.write.pool).importer, {
    onDerivedEmpty: () => undefined,
  });
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await poller[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("version_mismatch");
  expect(await count(databaseUrl, "files")).toBe(0);
  expect(await lastSuccess()).toEqual([]);
});

test("returns derived_empty, stops polling, and calls onDerivedEmpty when derived.meta has no row", async ({
  databaseUrl,
}) => {
  const { ctx } = await polling(databaseUrl, 1);
  await withClient(databaseUrl, async (client) => {
    await client.query("truncate derived.meta");
  });
  const onDerivedEmpty = vi.fn();

  const poller = startPoller(ctx, testIngest(ctx, ctx.db.write.pool).importer, { onDerivedEmpty });
  await nextPoll(Temporal.Duration.from({ seconds: 0 }));
  await vi.waitFor(() => {
    expect(onDerivedEmpty).toHaveBeenCalledOnce();
  }, SLOW_RUNNER);
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL.total("milliseconds") * 2);
  await poller[Symbol.asyncDispose]();

  expect(lastOutcome()).toBe("derived_empty");
  expect(pollSpans()).toHaveLength(1);
  expect(await count(databaseUrl, "files")).toBe(0);
});
