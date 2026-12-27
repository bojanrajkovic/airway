// Writes the tables that come from STR.edf and Identification.tgt: daily_usage, settings_changes,
// device, those files' `files` rows, and the `nights` rows of nights without detail files.
import type pg from "pg";
import type { DerivedSchema } from "@airway/derived/ddl";
import { buildSummaryRows } from "@airway/derived/nights";
import { findSettingsChanges } from "@airway/derived/settings";
import type { UsedStrDay } from "@airway/derived/str";
import { FileChecksum, FileKind } from "@airway/contract/derived/values";
import { ruleSetFor } from "@airway/contract/profile";
import {
  ATTR_AIRWAY_DEVICE_MODEL,
  ATTR_AIRWAY_DEVICE_SERIAL,
  ATTR_AIRWAY_ROWS,
} from "../../attributes.ts";
import type { Config } from "../../config.ts";
import { inTransaction } from "../../db/transaction.ts";
import type { Logger } from "../../logger.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";
import type { DeviceIdentification } from "../files/identification.ts";
import type { StrFile } from "../files/str.ts";
import type { ReadyFile } from "../files/versions.ts";

/**
 * Collects the parsed STR.edf, the device identification, and the root files' versions for
 * `StrWriter.write`. `str.days` lists every saved day, including days that the
 * current STR.edf doesn't cover.
 */
type StrInput = {
  str: StrFile;
  identification: DeviceIdentification;
  /** Lists the ready STR.edf and Identification.tgt, and Identification.crc when the folder has one. */
  files: readonly ReadyFile[];
};

/** Counts the rows that `StrWriter.write` inserted into each table. */
type StrCounts = { daily_usage: number; settings_changes: number; files: number; nights: number };

/** Returns the first used day, or undefined when the machine was never used. */
const getFirstUsedDay = (str: StrFile): Temporal.PlainDate | undefined =>
  str.days.find(({ used }) => used)?.day;

const getUsage = (day: UsedStrDay): number | null => day.signals["usage"] ?? null;

/**
 * Deletes the `nights` rows without details, then inserts each of `rows` whose night isn't in
 * `nights`. Returns the number of rows inserted.
 */
async function replaceSummaryRows(
  client: pg.ClientBase,
  rows: readonly Readonly<Record<string, unknown>>[],
): Promise<number> {
  await client.query("delete from nights where not has_details");
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].join(", ");

  if (columns === "") {
    return 0;
  }

  const { rowCount } = await client.query(
    `insert into nights (${columns})
     select ${columns} from jsonb_populate_recordset(null::nights, $1)
     on conflict (night) do nothing`,
    [JSON.stringify(rows)],
  );

  return rowCount ?? 0;
}

/** Writes the tables that come from STR.edf and Identification.tgt. */
export class StrWriter {
  private readonly log: Logger;

  constructor(
    logger: Logger,
    private readonly config: Pick<Config, "patient" | "timeZone">,
  ) {
    this.log = logger.child({ module: "StrWriter" });
  }

  /**
   * In one transaction, replaces daily_usage, settings_changes, and device. The same transaction
   * replaces the `files` rows of STR.edf, Identification.tgt, and Identification.crc, and the
   * `nights` rows without details.
   *
   * - `daily_usage` has a row for every day in `str.days` from the first used day on. An unused day has
   *   0 hours.
   * - `settings_changes` has a row for each setting that changed between a used day and the used
   *   day before it, from the first used day on. The first used day on another machine also has a
   *   `machine` row with null values.
   * - STR.edf's row is `unchecked`, with `bad_records` set to the number of records whose Crc16
   *   doesn't match. Identification.tgt's row records the result of the Identification.crc check. Identification.crc's row is
   *   `unchecked`.
   * - `nights` has a row from `buildSummaryRows` for each day that has usage and no imported detail
   *   files. `writeNight` replaces that row when ingest imports the detail files.
   *
   * Logs STR.edf's bad records and `date_mismatch` warnings at `warn`. On a failure, the previous
   * rows stay in place.
   */
  @Traced()
  async write(
    client: pg.ClientBase,
    schema: DerivedSchema,
    { str, identification, files }: StrInput,
  ): Promise<StrCounts> {
    const span = getCurrentSpan();
    const first = getFirstUsedDay(str);
    const days =
      first === undefined
        ? []
        : str.days.filter(({ day }) => Temporal.PlainDate.compare(day, first) >= 0);
    const changes = first === undefined ? [] : findSettingsChanges(str.days, first);
    const rootFiles = files.filter(({ night }) => night === null);
    const getChecksum = ({ kind }: ReadyFile): FileChecksum =>
      kind === FileKind.Identification ? identification.check : FileChecksum.Unchecked;
    const countBadRecords = ({ kind }: ReadyFile): number | null =>
      kind === FileKind.Str ? str.badRecords.length : null;

    const summaryRows = buildSummaryRows(str.days, {
      zone: this.config.timeZone,
      ruleSetOf: (night) => ruleSetFor(night, this.config.patient),
    }).map(({ signals, ...computed }) => ({ ...computed, ...signals }));

    const nights = await inTransaction(client, schema, async () => {
      await client.query("delete from daily_usage");
      await client.query("delete from settings_changes");
      await client.query("delete from device");
      await client.query("delete from files where night is null");
      await client.query(
        "insert into daily_usage (day, usage) select * from unnest($1::date[], $2::double precision[])",
        [
          days.map(({ day }) => day.toString()),
          days.map((day) => (day.used ? (getUsage(day) ?? 0) : 0)),
        ],
      );
      await client.query(
        `insert into settings_changes (night, setting, old_value, new_value)
         select * from unnest($1::date[], $2::text[], $3::double precision[], $4::double precision[])`,
        [
          changes.map(({ night }) => night.toString()),
          changes.map(({ setting }) => setting),
          changes.map(({ old_value }) => old_value),
          changes.map(({ new_value }) => new_value),
        ],
      );
      await client.query("insert into device (serial, model) values ($1, $2)", [
        identification.device.serial,
        identification.device.model,
      ]);
      await client.query(
        `insert into files (path, kind, night, segment, size, sha256, ctime, checksum, bad_records)
         select path, kind, null, null, size, sha256, ctime, checksum, bad_records
         from unnest($1::text[], $2::text[], $3::bigint[], $4::text[], $5::timestamptz[], $6::text[], $7::int[])
           as f (path, kind, size, sha256, ctime, checksum, bad_records)`,
        [
          rootFiles.map(({ path }) => path),
          rootFiles.map(({ kind }) => kind),
          rootFiles.map(({ size }) => size),
          rootFiles.map(({ sha256 }) => sha256),
          rootFiles.map(({ ctime }) => ctime.toString()),
          rootFiles.map(getChecksum),
          rootFiles.map(countBadRecords),
        ],
      );

      return await replaceSummaryRows(client, summaryRows);
    });

    const counts: StrCounts = {
      daily_usage: days.length,
      settings_changes: changes.length,
      files: rootFiles.length,
      nights,
    };

    span.setAttributes({
      [ATTR_AIRWAY_ROWS("daily_usage")]: counts.daily_usage,
      [ATTR_AIRWAY_ROWS("settings_changes")]: counts.settings_changes,
      [ATTR_AIRWAY_ROWS("files")]: counts.files,
      [ATTR_AIRWAY_ROWS("nights")]: counts.nights,
      [ATTR_AIRWAY_DEVICE_SERIAL]: identification.device.serial,
      [ATTR_AIRWAY_DEVICE_MODEL]: identification.device.model,
    });
    if (str.badRecords.length > 0) {
      this.log.warn({ badRecords: str.badRecords }, "STR.edf records don't match their Crc16");
    }

    if (str.warnings.length > 0) {
      this.log.warn(
        { warnings: str.warnings },
        "STR.edf records' Date fields don't match their positions",
      );
    }

    return counts;
  }

  /**
   * Returns how many `nights` rows are older than the first used day in `str.days`, and logs a `warn`
   * when there are any. Such nights mean STR.edf restarted its history before airway saved the
   * earlier days, so their usage is missing. Returns 0 when `str.days` has no used day.
   */
  @Traced()
  async checkHistory(client: pg.ClientBase, schema: DerivedSchema, str: StrFile): Promise<number> {
    const first = getFirstUsedDay(str);

    if (first === undefined) {
      return 0;
    }

    const { rows } = await client.query<{ count: string }>(
      `select count(*) as count from ${schema}.nights where night < $1::date`,
      [first.toString()],
    );
    const count = Number(rows[0]?.count ?? 0);

    if (count > 0) {
      this.log.warn(
        { nights: count, firstUsedDay: first.toString() },
        "nights are older than the first used day in the saved STR.edf days",
      );
    }

    return count;
  }
}
