import { appendFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { WaveformSignal, type WaveformData } from "@airway/contract/api/waveform";
import { FileKind } from "@airway/contract/derived/values";
import { readHeader } from "@airway/edf/header";
import { readRecords } from "@airway/edf/signals";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { pino } from "pino";
import { afterAll, describe, expect } from "vitest";
import { createPools, type Pools } from "../../src/db/pools.ts";
import { QueryRunner } from "../../src/query/run.ts";
import { WaveformService, type WaveformError } from "../../src/waveform/waveform-service.ts";
import { testContext } from "../support/context.ts";
import { folderContext, writeFolder } from "../support/cpap-folder.ts";

const ZONE = testContext().config.timeZone;
const { nights } = syntheticNights({
  seed: 31,
  nights: 3,
  start: Temporal.PlainDate.from("2030-01-07"),
  zone: ZONE,
})._unsafeUnwrap();
const { files, rows } = synthesize(nights, ZONE, {
  patient: Patient.Child,
  arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
})._unsafeUnwrap();

type SegmentRow = (typeof rows.segments)[number];

const seconds = (from: Temporal.Instant, to: Temporal.Instant): number =>
  from.until(to).total("seconds");
// Two segments in a row from one night, more than two minutes apart, each at least 20 minutes long.
const [BEFORE_GAP, AFTER_GAP] = rows.segments
  .toSorted((a, b) => Temporal.Instant.compare(a.ts, b.ts))
  .flatMap((segment, i, all): [SegmentRow, SegmentRow][] => {
    const next = all[i + 1];

    return next !== undefined &&
      next.night.equals(segment.night) &&
      seconds(segment.ended_at, next.ts) > 120 &&
      seconds(segment.ts, segment.ended_at) > 1200 &&
      seconds(next.ts, next.ended_at) > 1200
      ? [[segment, next]]
      : [];
  })[0] ?? [rows.segments[0], rows.segments[1]];
const NIGHT = BEFORE_GAP?.night ?? Temporal.PlainDate.from("2030-01-07");
const START = BEFORE_GAP?.ts ?? Temporal.Instant.from("2030-01-08T03:00:00Z");

const logger = pino({ level: "silent" });
let pools: Pools | undefined = undefined;
let loading: Promise<void> | undefined = undefined;

type Read = {
  root: string;
  window: (from: Temporal.Instant, to: Temporal.Instant, buckets?: number) => Promise<WaveformData>;
  failure: (night?: Temporal.PlainDate) => Promise<WaveformError>;
};

/** Writes the synthetic folder for this test and returns functions that read windows from it. */
async function reader(databaseUrl: string): Promise<Read> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
  });
  await loading;
  pools ??= createPools({ databaseUrl }, logger);

  const root = await writeFolder(files);
  const service = new WaveformService(
    new QueryRunner({ db: pools, logger }, "api"),
    folderContext(root),
  );
  const { signal } = new AbortController();

  return {
    root,
    window: async (from, to, buckets = 100) =>
      (await service.window({ night: NIGHT, from, to, buckets }, signal))._unsafeUnwrap(),
    failure: async (night = NIGHT) =>
      (
        await service.window(
          { night, from: START, to: START.add({ minutes: 5 }), buckets: 100 },
          signal,
        )
      )._unsafeUnwrapErr(),
  };
}

const pathOf = (kind: FileKind, segment: SegmentRow | undefined): string =>
  rows.files.find(
    (file) =>
      file.kind === kind && file.night?.equals(NIGHT) === true && file.segment === segment?.segment,
  )?.path ?? "";

afterAll(async () => {
  await pools?.[Symbol.asyncDispose]();
});

// Loading the nights can take longer than Vitest's default timeout.
describe("WaveformService.window", { timeout: 30_000 }, () => {
  test("returns ranges for flow and raw leak samples in L/min for five minutes of one file", async ({
    databaseUrl,
  }) => {
    const { window } = await reader(databaseUrl);
    const from = START.add({ minutes: 10 });
    const { signals } = await window(from, from.add({ minutes: 5 }));
    const [flow] = signals.flow.pieces;
    const [leak] = signals.leak.pieces;
    const stored = rows.samples
      .filter(
        ({ ts }) =>
          Temporal.Instant.compare(ts, from) >= 0 &&
          Temporal.Instant.compare(ts, from.add({ minutes: 5 })) < 0,
      )
      .map(({ signals: { leak: value } }) => (value ?? Number.NaN) * 60);

    expect(Object.values(WaveformSignal).map((name) => signals[name].pieces.length)).toEqual([
      1, 1, 1, 1,
    ]);
    expect(Object.values(WaveformSignal).map((name) => signals[name].unit)).toEqual([
      "L/min",
      "cmH₂O",
      "L/min",
      "",
    ]);
    // 7,500 flow samples in 100 buckets is 75 samples, or 3 s, per bucket.
    expect(flow).toMatchObject({ kind: "range", step: 3000 });
    // 150 leak samples in 100 buckets is fewer than two per bucket.
    expect(leak).toMatchObject({ kind: "samples", start: from, step: 2000 });
    expect(stored).toHaveLength(150);
    expect(leak?.kind === "samples" && leak.values).toEqual(
      stored.map((value): unknown => expect.closeTo(value, 6)),
    );
  });

  test("returns each bucket's lowest and highest pressure from the BRP file", async ({
    databaseUrl,
  }) => {
    const { window } = await reader(databaseUrl);
    const from = START.add({ minutes: 10 });
    const [pressure] = (await window(from, from.add({ minutes: 5 }))).signals.pressure.pieces;
    const path = pathOf(FileKind.Brp, BEFORE_GAP);
    const bytes = files.find((file) => file.path === path)?.bytes ?? new Uint8Array();
    const file = readHeader(bytes)._unsafeUnwrap();
    const { "Press.40ms": stored } = readRecords(bytes.subarray(file.header.headerBytes), file, [
      "Press.40ms",
    ])._unsafeUnwrap();
    // The window starts 10 minutes, or 15,000 samples, into the file. A bucket holds 75 samples.
    const buckets = Array.from({ length: 100 }, (_, i) =>
      Array.from(stored.subarray(15_000 + 75 * i, 15_075 + 75 * i)),
    );

    expect(pressure).toMatchObject({ kind: "range", start: from, step: 3000 });
    expect(pressure?.kind === "range" && pressure.min).toEqual(
      buckets.map((values): unknown => expect.closeTo(Math.min(...values), 6)),
    );
    expect(pressure?.kind === "range" && pressure.max).toEqual(
      buckets.map((values): unknown => expect.closeTo(Math.max(...values), 6)),
    );
  });

  test("returns every sample of a window that starts and ends inside a record", async ({
    databaseUrl,
  }) => {
    const { window } = await reader(databaseUrl);
    // A record is 60 s long, so both edges are 30 s into a record.
    const from = START.add({ minutes: 10, seconds: 30 });
    const to = from.add({ minutes: 3 });
    const [leak] = (await window(from, to)).signals.leak.pieces;
    const stored = rows.samples
      .filter(
        ({ ts }) => Temporal.Instant.compare(ts, from) >= 0 && Temporal.Instant.compare(ts, to) < 0,
      )
      .map(({ signals: { leak: value } }) => (value ?? Number.NaN) * 60);

    expect(stored).toHaveLength(90);
    expect(leak).toMatchObject({ kind: "samples", start: from });
    expect(leak?.kind === "samples" && leak.values).toEqual(
      stored.map((value): unknown => expect.closeTo(value, 6)),
    );
  });

  test("returns one piece per file for a window that crosses a gap between two files", async ({
    databaseUrl,
  }) => {
    const { window } = await reader(databaseUrl);
    const from = BEFORE_GAP?.ended_at.subtract({ minutes: 2 }) ?? START;
    const to = AFTER_GAP?.ts.add({ minutes: 2 }) ?? START;
    const { flow } = (await window(from, to)).signals;
    const ends = flow.pieces.map((piece) =>
      piece.start.add({
        milliseconds: piece.step * (piece.kind === "range" ? piece.min : piece.values).length,
      }),
    );

    expect(flow.pieces).toHaveLength(2);
    expect(seconds(ends[0] ?? to, flow.pieces[1]?.start ?? from)).toBeGreaterThan(60);
  });

  test("returns the event that started before the window and ends inside it", async ({
    databaseUrl,
  }) => {
    const { window } = await reader(databaseUrl);
    const event = rows.events.find(
      ({ night, duration }) => night.equals(NIGHT) && duration !== null && duration >= 4,
    );
    const from = event?.ts.add({ seconds: 2 }) ?? START;
    const { events } = await window(from, from.add({ seconds: 1 }));

    expect(event).toBeDefined();
    expect(events).toEqual([
      {
        ts: event?.ts,
        type: event?.type,
        duration: event?.duration,
        outsideMaskOn: event?.outside_mask_on,
      },
    ]);
  });

  test("returns empty lists of pieces for a window after the night's last segment", async ({
    databaseUrl,
  }) => {
    const { window } = await reader(databaseUrl);
    const last = rows.segments
      .filter(({ night }) => night.equals(NIGHT))
      .map(({ ended_at }) => ended_at)
      .toSorted((a, b) => Temporal.Instant.compare(a, b))
      .at(-1);
    const from = last?.add({ hours: 1 }) ?? START;
    const { signals, events } = await window(from, from.add({ minutes: 5 }));

    expect(Object.values(signals).flatMap(({ pieces }) => pieces)).toEqual([]);
    expect(events).toEqual([]);
  });

  test("returns file_changed for a file that grew after the import", async ({ databaseUrl }) => {
    const { root, failure } = await reader(databaseUrl);
    const path = pathOf(FileKind.Brp, BEFORE_GAP);

    await appendFile(join(root, path), new Uint8Array(3002));

    expect(await failure()).toEqual({ kind: "file_changed", path });
  });

  test("returns file_changed for a file that is gone", async ({ databaseUrl }) => {
    const { root, failure } = await reader(databaseUrl);
    const path = pathOf(FileKind.Pld, BEFORE_GAP);

    await rm(join(root, path));

    expect(await failure()).toEqual({ kind: "file_changed", path });
  });

  test("returns not_found for a night that has no data", async ({ databaseUrl }) => {
    const { failure } = await reader(databaseUrl);

    expect(await failure(Temporal.PlainDate.from("2031-06-01"))).toEqual({ kind: "not_found" });
  });
});
