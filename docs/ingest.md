# Ingest

This page explains how airway reads the CPAP data folder and fills the derived tables. Ingest imports one night at a time:

```mermaid
flowchart TD
  folder[("CPAP data folder")] --> scan["Scan: list the files"]
  scan --> ready["Readiness check: is each file complete?"]
  ready --> days["Save STR.edf's days, and read every saved day"]
  days --> plan["Plan: which nights are new or changed?"]
  plan --> segments
  subgraph worker["Ingest worker"]
    segments["Segments and sessions"] --> events["Events"] --> samples["2 s samples"] --> breaths["Breaths"]
  end
  breaths --> write["Write the night in one transaction"]
  write --> percentiles["Fill the week and month percentiles"]
  percentiles --> str["Rewrite daily_usage and settings_changes from the saved days"]
```

## Scanning

Ingest reads these files from the CPAP data folder and skips everything else, including SAD and CSL files:

```
STR.edf
Identification.tgt
Identification.crc
DATALOG/YYYYMMDD/*_BRP.edf           one folder per night
DATALOG/YYYYMMDD/*_PLD.edf
DATALOG/YYYYMMDD/*_EVE.edf
DATALOG/YYYYMMDD/*_{BRP,PLD,EVE}.crc
```

A file has changed when its size or its ctime (the time its content or metadata last changed) differs from the last scan. A `.crc` file holds the checksums of the file it's named after. When a `.crc` appears after its night was imported, ingest imports the night again and stores the result of the checksum check.

## Readiness

Files in the CPAP data folder can change while airway polls, so a file can be half-written. Ingest imports a file only when its size and ctime have stayed the same for 2 minutes and its size matches its header:

```mermaid
stateDiagram-v2
  [*] --> waiting: first sight
  waiting --> waiting: size or ctime changed (clock restarts)
  waiting --> ready: held for 2 minutes, header passes the size check
  waiting --> rejected: held for 2 minutes, truncated, partial record, or unreadable header
  ready --> waiting: size or ctime changed
  rejected --> waiting: size or ctime changed
```

- **Clock.** A poll times the 2 minutes on airway's clock, because the folder's clock can differ from airway's.
- **Rebuilds.** A rebuild checks each file only once, so it measures the 2 minutes from the earlier of the file's ctime and mtime (the time its content last changed). When a file has a recent ctime and an old mtime, the rebuild imports the file without waiting. A file that's still being written has a recent mtime, so the rebuild waits for it.
- **Rejected files.** Ingest rejects a file when any of these is true:
  - The file contains fewer records than its header declares.
  - The file ends partway through a record.
  - The file's header doesn't parse.

  Ingest skips a rejected file until the file changes, and logs each rejected version once, at `warn`.
- **Failed reads.** When ingest can't read a file's header, it tries again on every poll. If the reads still fail after 2 minutes, ingest rejects the file and can import the night without that file. When a later read succeeds, ingest marks the file ready, even if the file hasn't changed.

After a restart, the first poll compares the files with the `files` table. When all of a night's files match their rows, the poll skips the header reads, the hashing, and the 2-minute wait for that night. If every ctime changed, the first two polls read every header and hash every file, so they take longer than usual.

## Planning

The planner picks the nights to import from the files' states:

- **A whole night waits** while any of its files waits, so ingest never imports part of a night. It also waits until STR.edf is ready and a [saved day](#saved-days) covers that night.
- **A night is imported** when one of its ready files is new or has a different size or hash.
- **A rejected file is left out**, so a truncated file can't block its night. When the complete file arrives, ingest imports the night again.
- **Ingest keeps a night's rows when its files leave the folder.** The rows stay until a rebuild, which reads each night's files from the folder. A rebuild fails instead of dropping those nights, unless you pass `--allow-dropped-nights` ([Rebuild](#rebuild)).
- **A night that STR.edf marks unused is skipped.** The machine rewrites STR.edf around noon. Until then, the record for the night that just ended has -1 in every field, so that night looks unused. Every later poll plans the night again, and imports it once STR.edf records the day.

## Reading EDF files

The card's files use the European Data Format (EDF). BRP, PLD, SAD, and STR.edf are plain EDF. EVE and CSL are EDF+D, the variant that holds annotations and allows gaps between records. `@airway/edf` reads both.

### Headers

An EDF file starts with a 256-byte main header, followed by 256 bytes for each signal. These details of the machine's headers matter when you read them:

- The text is UTF-8.
- The start date has a two-digit year. As EDF+ specifies, 85 to 99 mean 19xx and the rest mean 20xx.
- The record count can be -1, which means that the machine never filled it in, or lower than the number of records in the file. airway computes the count from the file's size.
- The recording field can contain a different start date from the date field. airway uses the date field, adds an `edf.warning` span event, and logs a warning.

### Data records

After the header come the data records, back to back. Each record holds every signal's next run of samples, in header order, as little-endian 16-bit integers. On the card, every record ends with a Crc16 sample. A BRP record holds 60 s:

```mermaid
flowchart LR
  flow["Flow.40ms<br/>1,500 samples"] --> press["Press.40ms<br/>1,500 samples"] --> crc["Crc16<br/>1 sample"]
```

The header maps each signal's digital range to a physical range, such as L/s. The machine writes -1 for "no value" in a signal whose digital range excludes -1, so airway reads any value outside the digital range as missing.

### Annotations

EVE and CSL records last 0 s and hold time-stamped annotation lists (TALs). Each TAL is an onset in seconds from the file's start, an optional duration, and one or more texts:

```
+0 \x14 \x14 \0                        timekeeping TAL: no text
+1260 \x15 12 \x14 Hypopnea \x14 \0     onset 1260 s, duration 12 s
```

EDF+ requires a timekeeping TAL in every record. On the card it's always `+0`, so airway drops it.

### Checksums

The card has two kinds of checksum:

- **In each record.** The record's last sample, Crc16, is the CRC-16/CCITT-FALSE of the record's other bytes, as a little-endian number.
- **In a `.crc` file.** A night file's `.crc` is 8 bytes long: a CRC-32 of the file's first 256 bytes, then one of the rest, both little-endian. The `.crc` of Identification.tgt is 4 bytes long, and holds one CRC-32 of the whole file.

The machine writes a `.crc` for only some night files, and never for STR.edf. A file without one is `unchecked` in the `files` table.

Ingest still imports a night when a checksum doesn't match, because the rest of the night's data can be good. airway logs a warning and sets the night's `possibly_corrupted` column. A night is possibly corrupted when one of its BRP, PLD, or EVE files:

- doesn't match its `.crc`
- has a record whose Crc16 doesn't match
- was rejected by the readiness check

## Segments

A segment is the stretch of time that one BRP file recorded. The machine sometimes starts a new BRP file in the middle of a mask-on period, so a session can hold several segments:

```mermaid
flowchart TD
  night["Night: DATALOG folder"] --> brp["BRP file with records"]
  night --> skip["Header-only BRP or PLD file:<br/>header_only warning"]
  brp --> segment["Segment, numbered from 1 in time order"]
  pld["PLD file with records"] -->|"overlaps most,<br/>earlier on a tie"| segment
  pld -->|"doesn't overlap any segment"| loose["unattached_pld warning"]
  segment --> session["Session"]
```

- A segment's length comes from the records on disk, so a file whose header undercounts still produces the full segment.
- Two BRP files that are seconds apart are two segments, because the recording stopped in the gap between them.
- A PLD file starts about 1 s after its BRP file. The machine can also split a PLD file while the BRP file continues, and both halves attach to the same segment.
- A PLD file that doesn't overlap any segment usually means that its BRP file was rejected.

Each warning becomes an `ingest.segment_warning` span event and a `warn` log.

## Sessions

A session is one mask-on period. `buildSessions` in `@airway/derived/sessions` builds a night's sessions from STR.edf and the night's BRP segments:

1. Each used STR.edf slot is a session with `source = str`. Its times are the slot's minutes since noon on the device clock, converted with the home zone's winter offset ([Configuration](configuration.md#the-cpaps-clock)). A slot 0 with a mask-off but no mask-on starts at noon. `buildSessions` skips a slot whose mask-on and mask-off are the same minute, because the period lasted under a minute. `MaskEvents`, STR.edf's count of mask-on and mask-off events, still includes that period.
2. `buildSessions` adds each BRP segment to the `str` session that it overlaps most. It allows 60 s on either side, because STR.edf stores times in whole minutes.
3. STR.edf has only 10 slots, but `MaskEvents` counts every period. `buildSessions` groups the segments that don't match a slot, and starts a new group after a gap of more than 90 s. Each group becomes a session with `source = derived`.
4. Sessions are numbered from 1 in time order. A night is flagged approximate when its session count differs from `MaskEvents / 2`.

The 90 s join can't be exact: the machine starts new BRP files inside one period, and some gaps between files are longer than some short mask-off breaks. The approximate flag tells the reader when the counts disagree.

`assignEvents` puts each event in the session that contains it, allowing 60 s on either side. An event outside every session goes to the nearest one and is marked `outside_mask_on`, so the sessions' counts add up to the night's total. On a night without sessions, `assignEvents` leaves each event's session empty.

## STR.edf

STR.edf is the machine's daily summary, with one 86,400 s record per day:

- A day's date is the header's start date plus the record's index.
- On an unused day, the machine writes -1 for every value except the date. airway checks `OnDuration` to tell whether a day was used.
- `MaskOn` and `MaskOff` each have 10 slots, in minutes since noon on the device clock.
- The file can cover months before the first DATALOG folder.
- A bad record in STR.edf doesn't mark a night as possibly corrupted, because the one file covers every night. The `files` table counts the bad records.

### Saved days

A new SD card or a machine reset restarts STR.edf's history, so the new file lacks every earlier day. A night's mask-on times and machine statistics come only from STR.edf, so every import saves STR.edf's days in the [`card` schema](data-model.md#saved-stredf-days) and then works from all the saved days.

A newer record replaces the saved one for the same machine and day, unless the saved day is used and the newer record is unused or fails its Crc16 check. `daily_usage` has no row for a day that no STR.edf covered, because airway can't tell whether the machine was used.

airway stores one patient's data, so it combines the days from every machine into one history. When a new machine's STR.edf marks a day unused but the old machine was used that day, airway uses the old machine's record.

After you switch to another machine, keep the old machine's DATALOG folders in the CPAP data folder. A [rebuild](#rebuild) needs them to import the old machine's nights.

### Nights without detail files

STR.edf can contain a day's statistics when the CPAP data folder has no DATALOG folder for that day. Ingest writes a `nights` row for every saved day that has usage and no imported detail files, so summaries and queries include that day's usage, AHI, leak, and pressure. The row's `has_details` is false. If ingest later imports the day's detail files, it replaces the row.

STR.edf lists at most 10 mask-on periods, but `MaskEvents` counts every one. Ingest sets `sessions` and `longest_stretch` only when the list agrees with the count. Otherwise both are null, because STR.edf might not list the longest period.

The `sessions` table has rows only for nights with detail files, and the waveform viewer can open only those nights.

## Events

EVE files hold the events that the machine scored, such as apneas and hypopneas:

- An annotation's onset is the event's end, so an event starts at its onset minus its duration.
- The machine doesn't time hypopneas and arousals, and writes a duration of 0 for them. airway stores that 0 as null.
- airway stores a label that it doesn't recognize as an `other` event with its original text.
- An EVE file that fails to read or parse fails its night. With only some of the night's events, the [AHI (apnea-hypopnea index) check](scoring.md#the-ahi-check) would be wrong.

Ingest skips CSL files, which hold the machine's Cheyne-Stokes respiration periods. Before airway can read them, it needs a sample CSL file that contains a period.

Search traces for these span events. Each one also has a log line:

| Span event | Meaning |
|---|---|
| `ingest.unknown_event_label` | An EVE file has a label that airway doesn't recognize |
| `ingest.ahi_mismatch` | airway's AHI differs from the machine's, or STR.edf has no AHI for the night |
| `ingest.event_file_failed` | An EVE file failed to read or parse, so its night failed |

## Breaths

airway detects breaths in the 25 Hz flow of each BRP file. The smoothing filter, the 0.01 L/s threshold, and the 1.0 s minimum come from a prototype whose breath rate matched the machine's respiratory rate:

```mermaid
stateDiagram-v2
  [*] --> None
  None --> In: flow ≥ +0.01 L/s
  None --> Out: flow ≤ −0.01 L/s
  Out --> In: flow ≥ +0.01 L/s / onset at the zero crossing, if ≥ 1.0 s after the last onset
  In --> Out: flow ≤ −0.01 L/s / out-breath starts at the zero crossing
```

- A breath lasts until the next one starts, so a pause belongs to the breath before it.
- Detection runs on each file separately. It drops the flow before a file's first onset, and the file's last breath, because that breath has no end.
- The detector finds breaths in smoothed flow, but it measures inspiratory volume from the raw flow. Smoothing mixes the negative flow around each crossing into the in-breath, which would lower the volume.

## Ingest workers

Worker threads check the files and compute the nights, so a long import never blocks HTTP requests. `AIRWAY_INGEST_WORKERS` sets the maximum number of threads. They run at a lower priority than the main thread, so requests run first when the CPUs are busy.

```mermaid
sequenceDiagram
  participant Main as main thread
  participant Worker as worker thread
  Main->>Worker: files to check, trace context
  Worker->>Worker: read each file's header, hash the file, or both
  Worker-->>Main: the headers and hashes
  Main->>Main: decide which files are ready, plan the nights
  Main->>Worker: the night's files, trace context
  Worker->>Worker: read the files, compute the night
  Worker-->>Main: the night's rows, buffers transferred
  Main->>Main: record metrics, write the night
```

Only the main thread has database connections, so it writes each night that a worker returns.

## Night writes

Each night is written in one transaction. If a statement fails, Postgres rolls back the transaction, and the night's previous rows stay in the tables.

A night's `arrived_at` is the newest ctime among its files. It comes from the files on disk, so a rebuild doesn't change it unless a file's ctime changed.

A poll commits its nights first and recomputes their weeks' and months' [percentiles](data-model.md#period-percentiles) afterward, in another transaction. A query can therefore briefly return a new night with the old percentiles.

## Import pass

Polls and rebuilds both run the steps at the top of this page. They differ in what they plan and where they write:

| | Poll | [Rebuild](#rebuild) |
|---|---|---|
| Writes to | `derived` | `derived_next` |
| Plans | Nights whose files differ from the `files` table | Every night with ready files |
| Starts a file's 2-minute wait | When a poll first sees the version | At the file's [last change](#readiness) |
| Percentiles | The weeks and months of the committed nights | Every week and month |

- **A failed night doesn't stop the pass.** Ingest logs it and continues with the other nights. Only nights that commit get rows in `files`, so the next poll plans the failed night again.
- **Losing the lock stops the writes.** One database session holds airway's advisory lock for the whole pass. If that session ends, for example because Postgres restarts, ingest stops writing nights, because another process can then take the lock and write to the same tables.
- **The first poll recomputes every percentile.** The previous process may have stopped after it committed a night and before it recomputed that night's week and month.

## Polling

The first poll runs as soon as [startup](#startup) finishes. Each later poll starts 5 minutes after the previous one ends, so polls never overlap.

```mermaid
flowchart TD
  timer[the loop's timer fires] --> lock{try the advisory lock}
  lock -- held elsewhere --> skipped[skipped]
  lock -- taken --> meta{read derived.meta}
  meta -- another version --> mismatch[version_mismatch]
  meta -- missing or no row --> empty[derived_empty]
  meta -- this version --> pass[import into derived]
  pass -- error, or a night failed --> failed[failed]
  pass -- STR.edf not ready --> waiting[waiting]
  pass -- every night committed --> ok[ok: record last_success]
  skipped --> retry[poll again in 10 seconds]
  empty --> startup[go back to startup with no wait]
  mismatch & failed & waiting & ok --> next[poll again in 5 minutes]
```

The `airway.ingest.poll.outcome` attribute on each `Poller.poll` span is one of the outcomes in the diagram:

- `skipped`: a rebuild or a notes migration holds the lock. The next poll comes after 10 seconds.
- `version_mismatch`: `derived` was built by another `derived_version`. During a rolling update, the old pod keeps polling for a few seconds after the new pod swaps in its rebuild. Without this check, the old pod would write rows scored by the old code.
- `derived_empty`: `derived.meta` is missing or has no row, so the loop goes back to startup and rebuilds.
- `waiting`: STR.edf isn't ready, so every night waits.
- `failed`: a step threw an error, or at least one night failed.
- `ok`: every planned night committed. A poll that finds nothing new is also `ok`.

Only an `ok` poll updates the `airway.ingest.last_success` metric, and the value is that poll's start time. While STR.edf stays unreadable, the metric keeps its old value.

## Rebuild

A rebuild computes every derived table again from the CPAP data folder. The server runs one at [startup](#startup) when `derived` is missing, empty, or from another `derived_version`. You can also [run one by hand](operations.md#rebuild-by-hand). Queries keep reading `derived` while the rebuild loads `derived_next`, and then the two schemas swap.

```mermaid
sequenceDiagram
  participant R as rebuild
  participant P as Postgres
  participant Q as API query
  R->>P: advisory lock (wait)
  R->>P: create derived_next, save STR.edf's days
  R->>P: count the nights it would drop
  R->>P: load every night
  R->>P: build indexes, add foreign keys, fill percentiles
  R->>P: rewrite the STR.edf tables, write meta
  Q->>P: select from derived (old tables)
  R->>P: rename derived to derived_old, derived_next to derived
  Q-->>P: finishes on the old tables
  R->>P: drop derived_old (waits for Q)
  R->>P: advisory unlock
```

- **The lock.** The rebuild holds the advisory lock for its whole run, so polls skip and notes migrations wait.
- **Dropped nights.** A rebuild can import a night only if the night has a complete file in DATALOG and a used [saved day](#saved-days). When a night in `derived` has details but is missing the file or the used day, the rebuild fails with `nights_dropped` before it loads any night. `--allow-dropped-nights` turns the check off. If a dropped night has a saved day with usage, the rebuild writes a `nights` row from that day's statistics.
- **Indexes and keys.** The rebuild creates the indexes and foreign keys after the load. Building an index over loaded rows costs less than updating it on every insert.
- **Imports that would empty the tables.** The rebuild fails with `str_not_ready` when STR.edf isn't ready, and with `nothing_imported` when it planned nights but none committed. The machine rewrites STR.edf around noon, so a rebuild that starts within 2 minutes of the rewrite fails, and a later one succeeds.
- **Failed nights.** A night that fails to import doesn't stop the rebuild. The next poll imports it.
- **Loads that stop early.** The rebuild fails with `rebuild_stopped` when it can't get a database connection or loses the lock. If it swapped in the incomplete tables, queries would return no data for the missing nights.

The swap is one statement. A query that's already running finishes on the old tables, and a query that starts later reads the new ones. Dropping the old tables waits for the primary's queries to finish. Their statement timeouts end them within 10 s for the web app and 15 s for agents. A session without a timeout, such as psql, can delay the drop, and the rebuild holds the lock until the drop finishes. The drop doesn't wait for queries on a standby. The standby can cancel a long query, which then fails with an [`unavailable`](query.md#errors) error.

When a rebuild fails before the swap, it drops `derived_next`, and `derived` keeps serving.

## Startup

Ingest runs as a loop in the background. The server accepts requests and `/healthz` responds while the loop decides whether to rebuild, and during the rebuild.

```mermaid
stateDiagram-v2
  [*] --> deciding
  deciding --> polling: none, no wait
  deciding --> rebuilding: rebuild
  rebuilding --> polling: swapped, no wait
  rebuilding --> blocked: failed
  deciding --> blocked: failed to read meta
  blocked --> deciding: after 2 minutes
  polling --> polling: after 5 minutes, or 10 seconds after a skipped poll
  polling --> deciding: a poll finds derived empty, no wait
```

The decision depends on the row in `derived.meta`:

| `derived.meta` | Decision | Queries during the rebuild |
|---|---|---|
| the image's `derived_version` | `none` | no rebuild runs |
| missing | `rebuild`, reason `missing` | not served |
| no row | `rebuild`, reason `empty` | not served |
| another version, same schema hash | `rebuild`, reason `version_differs` | served from the old tables |
| another version, another schema hash | `rebuild`, reason `version_differs` | not served |

The stored version can be newer or older than the image's, so startup also rebuilds after a rollback.

The schema hash is a SHA-256 of the SQL that creates the derived tables, indexes, and keys. Two versions with the same hash have the same tables, so the new image's queries can read the old tables while the rebuild runs. Until the swap, those queries return the numbers that the old version computed. The hash covers all of the SQL's text, so adding an enum value to a check constraint or rewording a SQL comment changes it.

A failed pass logs a warning, waits 2 minutes, and decides again. The loop recovers from some failures by itself:

- `str_not_ready`: STR.edf usually changed within the last 2 minutes, and the next pass finds it ready.
- `lock_unavailable`: another session held the lock for 5 minutes.
- `rebuild_stopped`: the rebuild couldn't get a database connection, or it lost the lock. The next pass starts over.

A person has to fix the cause of `nights_dropped` and `nothing_imported`. [Rebuild by hand](operations.md#rebuild-by-hand) explains how to allow the dropped nights. Once any rebuild swaps in tables at the image's version, the next pass decides `none`.

While queries can't read `derived` on the primary, `/readyz` reports one of two reasons:

- `derived_rebuilding`: the loop is deciding or rebuilding.
- `derived_blocked`: the last pass failed. `reason` is the failed span's [`error.type`](observability.md#traces), such as `str_not_ready`, `unavailable`, or `DatabaseError`.
