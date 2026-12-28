// Writes one night's rows, and recomputes the period percentiles after a poll writes its nights.
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type pg from "pg";
import { from as copyFrom } from "pg-copy-streams";
import type { DerivedSchema } from "@airway/derived/ddl";
import { isPossiblyCorrupted } from "@airway/derived/nights";
import { rebuildPercentilesPart, recomputePeriodPercentiles } from "@airway/derived/percentiles";
import type { FileRow } from "@airway/derived/rows";
import { FileChecksum } from "@airway/contract/derived/values";
import {
  ATTR_AIRWAY_NIGHT,
  ATTR_AIRWAY_NIGHTS,
  ATTR_AIRWAY_PERCENTILES_SCOPE,
  ATTR_AIRWAY_ROWS,
} from "../../attributes.ts";
import { inTransaction } from "../../db/transaction.ts";
import { inSpanAsync } from "../../telemetry.ts";
import {
  generateBinaryCopy,
  BREATH_COLUMNS,
  encodeBreathRows,
  SAMPLE_COLUMNS,
  encodeSampleRows,
} from "./copy.ts";
import type { NightResult } from "../night/night.ts";
import type { NightFiles } from "../night/segments.ts";

/** Pairs a night's task with the result that `NightComputation.compute` returned for it. */
type ComputedNight = { task: NightFiles; result: NightResult };

/** Counts the rows that `writeNight` wrote to each table. */
type NightCounts = Record<
  | "sessions"
  | "segments"
  | "events"
  | "disconnections"
  | "adjustments"
  | "files"
  | "samples"
  | "breaths",
  number
>;

/** Returns the newest ctime among the night's ready files, or undefined when it has none. */
function getArrivedAt(task: NightFiles): Temporal.Instant | undefined {
  return [...task.files, ...task.eveFiles, ...task.crcFiles]
    .map(({ ctime }) => ctime)
    .reduce<Temporal.Instant | undefined>(
      (newest, ctime) =>
        newest === undefined || Temporal.Instant.compare(ctime, newest) > 0 ? ctime : newest,
      undefined,
    );
}

/** Returns the `files` rows of the night's ready BRP, PLD, EVE, and `.crc` files. */
function buildFileRows(task: NightFiles, result: NightResult): FileRow[] {
  const segmentOf = new Map(
    result.segments.segments.flatMap(({ segment, brp, plds }) =>
      [brp, ...plds].map(({ path }): [string, number] => [path, segment]),
    ),
  );
  const checks = new Map(result.checks.map((check) => [check.path, check]));

  return [...task.files, ...task.eveFiles, ...task.crcFiles].map(
    ({ path, kind, size, sha256, ctime }): FileRow => ({
      path,
      kind,
      night: task.night,
      segment: segmentOf.get(path) ?? null,
      size,
      sha256,
      ctime,
      checksum: checks.get(path)?.checksum ?? FileChecksum.Unchecked,
      bad_records: checks.get(path)?.bad_records ?? null,
    }),
  );
}

// Inserts `rows` into `table` with one parameter array per column, so one statement inserts all of
// a table's rows.
async function insertRows(
  client: pg.ClientBase,
  table: string,
  columns: readonly (readonly [name: string, type: string])[],
  rows: readonly (readonly unknown[])[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }

  await client.query(
    `insert into ${table} (${columns.map(([name]) => name).join(", ")})
     select * from unnest(${columns.map(([, type], i) => `$${(i + 1).toString()}::${type}[]`).join(", ")})`,
    columns.map((_column, i) => rows.map((row) => row[i])),
  );
}

const toText = (value: Temporal.Instant | Temporal.PlainDate): string => value.toString();

// COPYs `rows` into `table`'s `columns`. Each buffer in `rows` contains binary COPY tuples.
async function copyRows(
  client: pg.ClientBase,
  table: string,
  columns: readonly string[],
  rows: readonly Buffer[],
): Promise<void> {
  await pipeline(
    Readable.from(generateBinaryCopy(rows)),
    client.query(copyFrom(`copy ${table} (${columns.join(", ")}) from stdin (format binary)`)),
  );
}

/**
 * Replaces one night's rows in one transaction, in a `writeNight` span. It deletes the night's
 * `nights` row, and the delete cascades to the night's other tables. It then inserts the nights,
 * sessions, segments, events, disconnections, adjustments, and `files` rows, and COPYs the samples and breaths. A failed
 * statement rolls back the whole night.
 *
 * `arrived_at` is the newest ctime among the night's ready files. `possibly_corrupted` comes from
 * the files' checks and the number of rejected files. Each BRP and PLD row stores its segment
 * number. Header-only files, PLD files outside every segment, EVE files, and `.crc` files have a
 * null segment.
 */
export async function writeNight(
  client: pg.ClientBase,
  schema: DerivedSchema,
  { task, result }: ComputedNight,
): Promise<NightCounts> {
  const night = task.night.toString();
  const arrived = getArrivedAt(task);

  // This error means a bug in the planner, which plans only nights that have a new ready file.
  if (arrived === undefined) {
    throw new Error(`the task for ${night} has no ready files`);
  }

  const { row } = result.scored;
  const { signals, ...computed } = row;
  const nightRow = {
    ...computed,
    ...signals,
    night,
    possibly_corrupted: isPossiblyCorrupted(result.checks, task.rejected.length),
    arrived_at: toText(arrived),
  };
  const files = buildFileRows(task, result);
  const counts: NightCounts = {
    sessions: result.segments.sessions.length,
    segments: result.segments.segments.length,
    events: result.scored.events.length,
    disconnections: result.disconnections.length,
    adjustments: result.adjustments.length,
    files: files.length,
    samples: result.samples.reduce((sum, { ts }) => sum + ts.length, 0),
    breaths: result.breaths.reduce((sum, { ts }) => sum + ts.length, 0),
  };

  return await inSpanAsync("writeNight", async (span) => {
    span.setAttribute(ATTR_AIRWAY_NIGHT, night);

    await inTransaction(client, schema, async () => {
      const columns = Object.keys(nightRow);

      await client.query("delete from nights where night = $1", [night]);
      await client.query(
        `insert into nights (${columns.join(", ")})
         values (${columns.map((_column, i) => `$${(i + 1).toString()}`).join(", ")})`,
        Object.values(nightRow),
      );
      await insertRows(
        client,
        "sessions",
        [
          ["night", "date"],
          ["session", "smallint"],
          ["ts", "timestamptz"],
          ["ended_at", "timestamptz"],
          ["source", "text"],
        ],
        result.segments.sessions.map(({ session, start, end, source }) => [
          night,
          session,
          toText(start),
          toText(end),
          source,
        ]),
      );
      await insertRows(
        client,
        "segments",
        [
          ["night", "date"],
          ["segment", "smallint"],
          ["session", "smallint"],
          ["ts", "timestamptz"],
          ["ended_at", "timestamptz"],
        ],
        result.segments.segments.map(({ segment, session, start, end }) => [
          night,
          segment,
          session,
          toText(start),
          toText(end),
        ]),
      );
      await insertRows(
        client,
        "events",
        [
          ["night", "date"],
          ["session", "smallint"],
          ["ts", "timestamptz"],
          ["duration", "double precision"],
          ["type", "text"],
          ["label", "text"],
          ["source", "text"],
          ["outside_mask_on", "boolean"],
          ["excluded_by", "text"],
        ],
        result.scored.events.map((event) => [
          night,
          event.session,
          toText(event.ts),
          event.duration,
          event.type,
          event.label,
          event.source,
          event.outside_mask_on,
          event.excluded_by,
        ]),
      );
      await insertRows(
        client,
        "disconnections",
        [
          ["night", "date"],
          ["session", "smallint"],
          ["ts", "timestamptz"],
          ["ended_at", "timestamptz"],
        ],
        result.disconnections.map(({ session, start, end }) => [
          night,
          session,
          toText(start),
          toText(end),
        ]),
      );
      await insertRows(
        client,
        "adjustments",
        [
          ["night", "date"],
          ["adjustment", "text"],
          ["events", "integer"],
          ["minutes", "double precision"],
        ],
        result.adjustments.map(({ adjustment, events, minutes }) => [
          night,
          adjustment,
          events,
          minutes,
        ]),
      );
      await insertRows(
        client,
        "files",
        [
          ["path", "text"],
          ["kind", "text"],
          ["night", "date"],
          ["segment", "smallint"],
          ["size", "bigint"],
          ["sha256", "text"],
          ["ctime", "timestamptz"],
          ["checksum", "text"],
          ["bad_records", "integer"],
        ],
        files.map((file) => [
          file.path,
          file.kind,
          night,
          file.segment,
          file.size,
          file.sha256,
          toText(file.ctime),
          file.checksum,
          file.bad_records,
        ]),
      );
      await copyRows(
        client,
        "samples",
        SAMPLE_COLUMNS,
        result.samples.map((block) => encodeSampleRows(task.night, block)),
      );
      await copyRows(
        client,
        "breaths",
        BREATH_COLUMNS,
        result.breaths.map((block) => encodeBreathRows(task.night, block)),
      );
    });

    span.setAttributes(
      Object.fromEntries(Object.entries(counts).map(([table, n]) => [ATTR_AIRWAY_ROWS(table), n])),
    );

    return counts;
  });
}

/**
 * Recomputes the period percentiles of each week and month that `nights` fall in, or of every week
 * and month when `nights` is `all`. It runs in one transaction inside a `writePercentiles` span. A
 * query that runs during the recompute reads the old rows. The span's `airway.percentiles.scope` is
 * `all` or `nights`. When `nights` is a list, `airway.nights` is the number of
 * nights in it.
 */
export async function writePercentiles(
  client: pg.ClientBase,
  schema: DerivedSchema,
  nights: "all" | readonly [Temporal.PlainDate, ...Temporal.PlainDate[]],
): Promise<void> {
  await inSpanAsync("writePercentiles", async (span) => {
    span.setAttribute(ATTR_AIRWAY_PERCENTILES_SCOPE, nights === "all" ? "all" : "nights");

    if (nights !== "all") {
      span.setAttribute(ATTR_AIRWAY_NIGHTS, nights.length);
    }

    // On a year of synthetic nights, `rebuildPercentilesPart` takes 2.4 s and `rebuildAllPercentiles`
    // takes 8.6 s, so a full recompute uses `rebuildPercentilesPart`.
    const sql =
      nights === "all"
        ? `delete from ${schema}.period_percentiles; ${rebuildPercentilesPart(schema, 0, 1)}`
        : recomputePeriodPercentiles(schema, nights);

    await inTransaction(client, schema, async () => {
      await client.query(sql);
    });
  });
}
