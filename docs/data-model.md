# Data model

This page describes the datasets, their units, and the derived tables behind them.

## Datasets

A dataset is the form of a derived table that queries use. It has the same name as the table. There's one for nights, sessions, events, disconnections, adjustments, 2 s samples, and breaths.

`nights` keeps the machine's numbers apart from airway's. The machine's numbers are the primary ones. `ahi` is the AHI (apnea-hypopnea index) that the machine scored, and airway's event counts have their own column names.

airway stores an event's type as a spelled-out name, such as `obstructive_apnea`, instead of the machine's label, "Obstructive Apnea".

Each dataset has a grain, the shortest time step its rows can be bucketed into. The grain of `nights` and `adjustments` is `night`, because each of their rows covers a whole night. The grain of the others is `2s`. A [query](query.md#the-query-spec) can't bucket finer than the grain.

Three columns mean the same thing in every dataset that has them:

- `night` is the sleep day. It runs from noon to noon and is named for the date it starts on.
- `session` is the mask-on period's number within the night. `events`, `disconnections`, `samples`, and `breaths` each have it, so a query can break any of them down by session without a join.
- `hour_of_night` is the wall-clock hour in the home time zone.

## Columns

Each column is described once, in `@airway/contract/registry`. The query builder, the SQL compiler, and the agent tools all read that description.

A column's kind decides which filter operations it allows, so its definition doesn't list them. The definition of a `nights` metric also sets how airway combines the metric's values over a week or month. [Trends](trends.md#how-nights-combine) explains each way.

### Column SQL

Most columns read the table column with the same name. A computed column, such as `hour_of_night`, has its own SQL. The `sql` template that holds it accepts only other SQL from the source code, so text from a request can't get into a statement:

```ts
const hour = sql`extract(hour from ts at time zone ${homeZone})::int`;

render(hour, { homeZone: 3 });
// extract(hour from ts at time zone $3)::int
```

`homeZone` stands for the `AIRWAY_TIME_ZONE` setting, which airway passes to Postgres as a bound parameter.

## Units

A stored value keeps the machine's unit. The app converts some units for display: L/s becomes L/min, and L becomes mL. It writes cmH2O as cmH₂O and leaves the value unchanged. The SQL view shows values in stored units, such as leak in L/s. It also writes cmH2O as cmH₂O.

| Stored | Shown |
|---|---|
| 0.4 L/s | 24 L/min |
| 1.14 L/s | 68.4 L/min |
| 0.3 L | 300 mL |

Converting a stored value to display units and back returns the same value. A value typed in display units is converted before it's compared with stored values, so a leak of 24 L/min becomes 0.4 L/s.

The units are fixed in code because ResMed hasn't changed them: OSCAR hard-codes the same units for the S9, AirSense 10, and AirSense 11. Decoding still uses each file's own step, the size of one digital step in physical units, so a file with a different step decodes correctly.

A signal's number of decimals comes from its step. For example, leak has a step of 0.02 L/s, so it has 2 decimals. airway computes a breath's amplitude and inspiratory volume from the 25 Hz flow signal, so both use the flow signal's decimals.

## Derived tables

Everything airway derives from the card's files lives in one Postgres schema, `derived`. A [rebuild](ingest.md#rebuild) builds the same tables in `derived_next`, beside the ones in use, and then swaps them in. The days that airway saves from STR.edf live in the [`card`](#saved-stredf-days) schema. What people and agents write lives in the `notes` schema, which [Notes](notes.md) describes.

airway can rebuild every table from the card's files and the saved STR.edf days, but the tables are logged anyway. After a crash, a failover, or a switchover, Postgres empties unlogged tables, and a standby can never read them. Because the tables are logged, airway can answer queries after any of those events without a rebuild. In exchange, a rebuild takes longer, and the write-ahead log (WAL) that it writes is larger than the tables.

A rebuild writes the `meta` row after it loads every other table, so an empty `meta` means the tables are incomplete.

```mermaid
erDiagram
  nights ||--o{ sessions : has
  nights ||--o{ files : "read from"
  nights ||--o{ events : has
  sessions ||--o{ segments : has
  sessions ||--o{ events : contains
  sessions ||--o{ disconnections : contains
  nights ||--o{ adjustments : has
  segments ||--o{ files : "BRP and PLD"
  segments ||--o{ samples : has
  segments ||--o{ breaths : has
```

These columns need care in SQL:

- **`nights.has_details`** is false when airway has only the machine's [daily summary](ingest.md#nights-without-detail-files) for the night. Every column that airway computes from detail files is then null.
- **`events.ts`** is the event's start. When the machine doesn't time an event, `duration` is null and `ts` is the event's end.
- **`events.session`** is null when the night has no sessions.
- **`events.excluded_by`** is null when the event counts toward the [adjusted AHI](scoring.md#the-adjusted-ahi). On a night without an adjusted AHI, it can be null for an apnea during a disconnection.
- **`files.night`** is null for STR.edf, Identification.tgt, and Identification.crc.
- **`files.segment`** is the number of the segment that a BRP or PLD file's data belongs to. Both halves of a split PLD have the same number. It's null for every other file, for a BRP or PLD file with only a header, and for a PLD file that doesn't overlap any segment.
- **`files.checksum`** is `unchecked` for a file that ingest doesn't compare with a `.crc`.
- **`files.bad_records`** counts the records whose Crc16 doesn't match. It's null when ingest doesn't check the file's records.
- **`breaths.inspiratory_volume`** is slightly lower than the machine's `tidal_volume`, which the machine averages over several breaths.

| Table | One row per |
|---|---|
| `nights` | Night that has imported detail files or usage in STR.edf |
| `sessions` | Mask-on period |
| `segments` | BRP file with data |
| `events` | Event that the machine scored |
| `disconnections` | Stretch of time when the [hose was off](scoring.md#disconnections) |
| `adjustments` | Adjustment that changed a night's AHI or usage |
| `samples` | 2 seconds of therapy |
| `breaths` | Breath that airway detects in the flow signal |
| `files` | Imported file |
| `device` | Machine |
| `settings_changes` | Setting that changed on a used day, compared with the previous used day. The first used day on another machine also has a `machine` row with null values |
| `daily_usage` | [Saved STR.edf day](#saved-stredf-days), used or not, starting at the first used day |
| `period_percentiles` | Signal, for each week and each month |
| `meta` | The schema: one row with its `derived_version`, the hash of the SQL that built it, and when it was built |

### Keys

Deleting a `nights` row deletes that night's rows from `files`, `sessions`, `segments`, `events`, `disconnections`, `adjustments`, `samples`, and `breaths`, through `ON DELETE CASCADE` foreign keys. To import a night again, ingest deletes the night's `nights` row and then inserts the new rows, parent tables first. A segment can't be deleted while a `files` row references it.

A sample or breath references its segment together with the segment's session, so its `session` can't disagree with the segment's.

`settings_changes`, `daily_usage`, and `period_percentiles` don't reference `nights`, because they cover days and periods that have no `nights` row.

### Values

Signal values are `double precision`. A value written as the decimal text `0.4` is stored as exactly 0.4, and `leak = 0.4` matches it. A `real` column wouldn't match: Postgres widens it to compare, and its 0.4 becomes 0.4000000059604645.

Text columns with a fixed set of values, such as an event's `type`, have a CHECK constraint built from the enums in `@airway/contract/derived/values`. The registry's enum columns use the same enums.

### Period percentiles

`period_percentiles` stores the median (P50) and 95th percentile (P95) of leak and mask pressure for each week and month. Weeks start on Monday. The [trends page](trends.md#the-summary-service) reads these percentiles. A stored value equals the percentile that a query computes from the same samples, because both use `percentile_cont`.

## Saved STR.edf days

The `card` schema keeps every day that STR.edf has covered, because STR.edf [loses its earlier days](ingest.md#saved-days) when its history restarts. A rebuild doesn't drop it.

`str_days` has one row per machine and day, with the day's raw data record. The record includes the signals that airway doesn't read, so a later version can read them for old days too. `str_layouts` has the STR.edf headers that decode the records.

Ingest creates these tables itself, so imports don't have to wait for the notes migrations.
