// Saves STR.edf's raw records in the `card` schema, which a rebuild never replaces.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { StrDay } from "@airway/derived/str";
import { ATTR_AIRWAY_ROWS } from "../../attributes.ts";
import { getCurrentSpan, Traced } from "../../telemetry.ts";
import { decodeRecords, pickDays, splitStr, type StrFile } from "../files/str.ts";

const TABLES = `
create schema if not exists card;

-- Has a row for each set of signal headers that STR.edf has had. airway needs a record's signal
-- headers to decode the record.
create table if not exists card.str_layouts (
  -- Stores the SHA-256 of the signal headers.
  id text primary key,
  header bytea not null
);

create table if not exists card.str_days (
  serial text not null,
  day date not null,
  used boolean not null,
  -- Stores the day's data record as the machine wrote it, with every signal.
  record bytea not null,
  layout text not null references card.str_layouts,
  primary key (serial, day)
);
`;

// The main header comes before the signal headers. It contains the file's start date, so it changes
// with every restart. The layout ID hashes only the signal headers.
const MAIN_HEADER_BYTES = 256;

type SavedRow = { serial: string; day: string; record: Buffer; layout: string };

/** Saves and reads the days that STR.edf has covered, including days from before its history restarted. */
export class StrHistory {
  /**
   * Saves each of STR.edf's days, and creates the `card` tables when they don't exist. `bytes` is the
   * whole file, and `str` is what `readStr` returns for it. The file's record replaces the saved
   * record for the same machine and day. Two kinds of record never replace a used day's record:
   *
   * - An unused day's record. After a card swap, the new file's first record can be unused on a day
   *   that the old file recorded as used.
   * - A record whose Crc16 doesn't match.
   */
  @Traced()
  async save(
    client: pg.ClientBase,
    bytes: Uint8Array,
    { days, badRecords }: StrFile,
  ): Promise<void> {
    const { header, records } = splitStr(bytes);
    const bad = new Set(badRecords);
    const layout = createHash("sha256").update(header.subarray(MAIN_HEADER_BYTES)).digest("hex");

    await client.query(TABLES);
    await client.query(
      "insert into card.str_layouts (id, header) values ($1, $2) on conflict do nothing",
      [layout, Buffer.from(header)],
    );
    // The join leaves out the days that stay as they are. `on conflict do update` would lock each of
    // those rows on every poll, even if its `where` clause skipped the update.
    const { rowCount } = await client.query(
      `insert into card.str_days (serial, day, used, record, layout)
       select file.serial, file.day, file.used, file.record, $6
       from unnest($1::text[], $2::date[], $3::boolean[], $4::boolean[], $5::bytea[])
         as file (serial, day, used, intact, record)
       left join card.str_days as saved using (serial, day)
       where saved.day is null
         or ((saved.record, saved.layout) is distinct from (file.record, $6)
           and (not saved.used or (file.used and file.intact)))
       on conflict (serial, day) do update
         set used = excluded.used, record = excluded.record, layout = excluded.layout`,
      [
        days.map(({ serial }) => serial),
        days.map(({ day }) => day.toString()),
        days.map(({ used }) => used),
        days.map((_, record) => !bad.has(record)),
        records.map((record) => Buffer.from(record)),
        layout,
      ],
    );

    getCurrentSpan().setAttribute(ATTR_AIRWAY_ROWS("str_days"), rowCount ?? 0);
  }

  /**
   * Returns every saved day, oldest first, with the record that `pickDays` picks for each day. A day
   * that no STR.edf covered is missing from the list.
   */
  @Traced()
  async read(client: pg.ClientBase): Promise<StrDay[]> {
    const layouts = await client.query<{ id: string; header: Buffer }>(
      "select id, header from card.str_layouts order by id",
    );
    const { rows } = await client.query<SavedRow>(
      "select serial, day::text as day, record, layout from card.str_days order by serial",
    );
    const byLayout = Map.groupBy(rows, ({ layout }) => layout);

    return pickDays(
      layouts.rows.flatMap(({ id, header }) =>
        decodeRecords(
          header,
          (byLayout.get(id) ?? []).map(({ serial, day, record }) => ({
            serial,
            day: Temporal.PlainDate.from(day),
            record,
          })),
        ),
      ),
    );
  }
}
