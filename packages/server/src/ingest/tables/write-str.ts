// Writes the tables that come from STR.edf and Identification.tgt: daily_usage, settings_changes,
// device, and those files' `files` rows.
import type pg from "pg";
import { okAsync, type ResultAsync } from "neverthrow";
import type { DerivedSchema } from "@airway/contract/derived/ddl";
import { settingsChanges } from "@airway/contract/derived/settings";
import type { UsedStrDay } from "@airway/contract/derived/str";
import { FileChecksum, FileKind } from "@airway/contract/derived/values";
import {
  ATTR_AIRWAY_DEVICE_MODEL,
  ATTR_AIRWAY_DEVICE_SERIAL,
  ATTR_AIRWAY_ROWS,
} from "../../attributes.ts";
import { query, type QueryError } from "../../db/query.ts";
import { inTransaction, type WriteError } from "../../db/transaction.ts";
import type { Logger } from "../../logger.ts";
import { currentSpan, Traced } from "../../telemetry.ts";
import type { DeviceIdentification } from "../files/identification.ts";
import type { StrFile } from "../files/str.ts";
import type { ReadyFile } from "../files/versions.ts";

/** Collects the parsed STR.edf, the device identification, and the root files' versions for `StrWriter.write`. */
export type StrInput = {
  str: StrFile;
  identification: DeviceIdentification;
  /** Lists the ready STR.edf and Identification.tgt, and Identification.crc when the folder has one. */
  files: readonly ReadyFile[];
};

/** Counts the rows that `StrWriter.write` inserted into each table. */
type StrCounts = { daily_usage: number; settings_changes: number; files: number };

/** Returns STR.edf's first used day, or undefined when the machine was never used. */
const firstUsedDay = (str: StrFile): Temporal.PlainDate | undefined =>
  str.days.find(({ used }) => used)?.day;

const usage = (day: UsedStrDay): number | null => day.signals["usage"] ?? null;

/** Writes the tables that come from STR.edf and Identification.tgt. */
export class StrWriter {
  private readonly log: Logger;

  constructor(logger: Logger) {
    this.log = logger.child({ module: "StrWriter" });
  }

  /**
   * Replaces daily_usage, settings_changes, device, and the `files` rows of STR.edf,
   * Identification.tgt, and Identification.crc, in one transaction.
   *
   * - `daily_usage` has a row for every STR.edf day from the first used day on. An unused day has
   *   0 hours.
   * - `settings_changes` has a row for each setting that changed between a used day and the used
   *   day before it, from the first used day on.
   * - STR.edf's row is `unchecked`, with `bad_records` set to the number of records whose Crc16
   *   doesn't match. Identification.tgt's row records the result of the Identification.crc check. Identification.crc's row is
   *   `unchecked`.
   *
   * Logs STR.edf's bad records and `date_mismatch` warnings at `warn`. On a failure, the previous
   * rows stay in place.
   */
  @Traced()
  write(
    client: pg.ClientBase,
    schema: DerivedSchema,
    { str, identification, files }: StrInput,
  ): ResultAsync<StrCounts, WriteError> {
    const span = currentSpan();
    const first = firstUsedDay(str);
    const days =
      first === undefined
        ? []
        : str.days.filter(({ day }) => Temporal.PlainDate.compare(day, first) >= 0);
    const changes = first === undefined ? [] : settingsChanges(str.days, first);
    const rootFiles = files.filter(({ night }) => night === null);
    const checksum = ({ kind }: ReadyFile): FileChecksum =>
      kind === FileKind.Identification ? identification.check : FileChecksum.Unchecked;
    const badRecords = ({ kind }: ReadyFile): number | null =>
      kind === FileKind.Str ? str.badRecords.length : null;

    return inTransaction(client, schema, async () => {
      await client.query("delete from daily_usage");
      await client.query("delete from settings_changes");
      await client.query("delete from device");
      await client.query("delete from files where night is null");
      await client.query(
        "insert into daily_usage (day, usage) select * from unnest($1::date[], $2::double precision[])",
        [
          days.map(({ day }) => day.toString()),
          days.map((day) => (day.used ? (usage(day) ?? 0) : 0)),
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
          rootFiles.map(checksum),
          rootFiles.map(badRecords),
        ],
      );

      return {
        daily_usage: days.length,
        settings_changes: changes.length,
        files: rootFiles.length,
      };
    }).map((counts) => {
      span.setAttributes({
        [ATTR_AIRWAY_ROWS("daily_usage")]: counts.daily_usage,
        [ATTR_AIRWAY_ROWS("settings_changes")]: counts.settings_changes,
        [ATTR_AIRWAY_ROWS("files")]: counts.files,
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
    });
  }

  /**
   * Returns how many `nights` rows are older than STR.edf's first used day, and logs a `warn` when
   * there are any. Such nights mean STR.edf restarted its history after a new SD card or a machine
   * reset. `write` has already deleted the usage of the days before the restart. Returns 0 when
   * STR.edf has no used day.
   */
  @Traced()
  checkHistory(
    client: pg.ClientBase,
    schema: DerivedSchema,
    str: StrFile,
  ): ResultAsync<number, QueryError> {
    const first = firstUsedDay(str);

    if (first === undefined) {
      return okAsync(0);
    }

    return query<{ count: string }>(
      client,
      `select count(*) as count from ${schema}.nights where night < $1::date`,
      [first.toString()],
    ).map(({ rows }) => {
      const count = Number(rows[0]?.count ?? 0);

      if (count > 0) {
        this.log.warn(
          { nights: count, firstUsedDay: first.toString() },
          "nights are older than STR.edf's first used day",
        );
      }

      return count;
    });
  }
}
