# Ingest

This page explains how airway reads the CPAP data folder and builds the derived tables.

The importer isn't finished. This page describes the parts that are built, and the rules that ingest shares with the synthetic data generator.

## Scanning

Each poll starts with `FolderScanner.scan()`. It reads 16 night folders at a time. It lists the files that ingest reads from the CPAP data folder (`AIRWAY_CPAP_DATA_PATH`) in the order that `readdir` returns them, without opening any of them:

```
STR.edf, Identification.tgt,         night = null
Identification.crc
DATALOG/YYYYMMDD/*_BRP.edf           night = the folder's date
DATALOG/YYYYMMDD/*_PLD.edf
DATALOG/YYYYMMDD/*_EVE.edf
DATALOG/YYYYMMDD/*_{BRP,PLD,EVE}.crc
```

Each `ScannedFile` has its path relative to the folder, its kind, its night, and the size, ctime, and mtime from one `stat` call. A poll uses ctime only to detect a change. It times the 2-minute wait on airway's clock, because the folder's clock can differ from airway's. A rebuild also uses mtime, as [Readiness](#readiness) explains.

`nightFileType(name)` in `@airway/edf/airsense` reads a night file's type from the end of its name, such as `_BRP.edf` or `_BRP.crc`. The scan decides which types to list and which to skip. A `.crc` file holds the checksums of the file it's named after. The scan keeps the `.crc` of each file it lists, so import can verify the checksums. When a `.crc` arrives late, ingest plans that file's night again. The scan skips everything else and counts the skips by reason: SAD and CSL files and their `.crc` files, other entries, and folders whose names aren't real dates. The `FolderScanner.scan` span records the file count and each skip count. The scan finds nights only after the CPAP data folder has a `DATALOG` folder. Any read error fails the scan with `read_failed`, and the next poll tries again.

Every class that reads the CPAP data folder reads it through `CpapFolder`. Its methods read, open, or stat a file, or list a folder. Each method takes a path relative to the CPAP data folder, or `.` for the folder itself. When the file system can't read the file or folder, the method throws `ReadFailed` with that path and the file system's error in `cause`.

Ingest's EDF readers read each file in its own span and use `@airway/edf` to parse the bytes. Each reader takes a relative path too. It throws `ReadFailed` when it can't read the file and `EdfFormatError` when it can't parse the bytes, and both errors include the file's path.

- `EdfFiles.readHeader(path)` reads only a file's header and checks the file's size against it, in an `EdfFiles.readHeader` span. A header's length depends on its signal count: a BRP header is 1,024 bytes, and `STR.edf`'s is about 21 KB. `readHeader` reads the first 256 bytes, which include the header's length, and then reads the rest of the header. It skips the records because the readiness check reads every file's header. The span records the path, the format, the size verdict, the number of whole records on disk, and the warning count.
- `EdfFiles.read(path, type, labels?)` reads a whole file and parses it with `readEdf`, in an `EdfFiles.read` span. It passes `labels` to `readEdf`. It also runs both [checksum checks](#checksums) and returns their results with the file. The EVE, PLD, and BRP readers use it. The BRP reader asks for `Flow.40ms` only, because breath detection reads only flow and decoding `Press.40ms` too would double the time spent decoding samples. The span records:

  - the path
  - the format
  - the number of whole records on disk
  - the warning count
  - the checksum result
  - the number of bad records

`EdfFiles.readHeader` turns each header warning, such as a `startdate_mismatch`, into an `edf.warning` span event with the warning's kind and details, and logs the warning at `warn` with the file's path. `EdfFiles.read` only counts the warnings, because `readHeader` logged them when the readiness check read the header.

## Readiness

Files in the CPAP data folder can change while airway polls, so a file can be half-written. `FileVersions.check(seen, scan, { now, since, imported })` sorts each scanned file into ready, waiting, rejected, or unchanged. The poller keeps `seen` between polls, with one `SeenFile` per path. A `SeenFile` holds the file's size, its ctime, the time when that size and ctime were first seen, the parsed header, and the hash.

```mermaid
stateDiagram-v2
  [*] --> waiting: first sight
  waiting --> waiting: size or ctime changed (clock restarts)
  waiting --> ready: held for 2 minutes, header passes the size check
  waiting --> rejected: held for 2 minutes, truncated, partial record, or unreadable header
  ready --> waiting: size or ctime changed
  rejected --> waiting: size or ctime changed
```

- A file waits until its size and ctime have held for 2 minutes, measured on airway's clock. `checkReadiness`, a pure function, decides whether a file has waited long enough.
- The 2 minutes start at the time a new size and ctime count as first seen. For a poll, that's the poll's start time. A rebuild uses `lastChanged(file)`, which returns the earlier of the file's mtime and ctime, so a file that changed more than 2 minutes ago is ready on the first check. Copying the folder resets every ctime to the time of the copy. A copy that preserves file times writes each file's data and then sets the copy's mtime to the original's. A fresh copy of an old card therefore rebuilds at once. A file still being written has a current mtime and waits. A copy from a host with a skewed clock can set an mtime in the future. `lastChanged` then returns ctime.
- `FileVersions.check` reads a file's header through `EdfFiles.readHeader` only when the file's size or ctime changed, and the size check then decides whether the file is ready or rejected. Identification.tgt and `.crc` files aren't EDF, so `FileVersions.check` skips the header read, and they're ready once their size and ctime have held for 2 minutes.
- When a header read throws `ReadFailed`, `FileVersions.check` logs the error and reads the header again on the next poll, and the 2-minute wait keeps running. A file whose header won't parse is rejected as `unreadable` until the file changes, because parsing the same bytes would fail the same way.
- A rejected file is logged once per version at `warn`, with its path, reason, size, declared records, and records on disk.
- `FileVersions.check` hashes a ready file once per version. It reads the whole file and hashes it with SHA-256 on Node's thread pool, inside a `FileVersions.hash` span. The main thread stays free while a rebuild hashes every file on the card. A file's version is its path, size, and hash.
- `FileVersions.check` reads and hashes 16 files at a time. `ready`, `waiting`, and `rejected` each list their files in scan order.
- When nothing in the folder changed, a poll runs the scan and skips the header reads and the hashing.
- `FileVersions.check` drops a path from `seen` when the scan no longer lists it. When a file can't be hashed, `FileVersions.check` logs the failure and drops the file from `seen`, so the next poll treats it as a new file and it waits again.

The `FileVersions.check` span records how many files are ready, unchanged, waiting, and rejected.

### Files that are already imported

After a restart, `seen` starts empty. Without the `files` rows, the first poll would read every header, every file would wait 2 minutes again, and the second poll would hash every file. `FileVersions.check` skips that work when it has `imported`, the `files` rows that the poller reads at the start of each poll. Each row has the path, size, ctime, and hash of a file as ingest imported it.

- A scanned file **matches** when `seen` has no entry for it and its size and ctime equal its row's. `files.ctime` has microsecond precision, so the comparison ignores differences below a microsecond. `FileVersions.check` adds a `seen` entry for a matched file, with the row's hash and an unread header. The file was stable when ingest imported it, so the file skips the 2-minute wait.
- When every file in a night has an unread header, and its size and ctime equal those in both its `seen` entry and its row, `FileVersions.check` lists the night's files in `unchanged`. It skips the header reads and the hashing for that night. `FileVersions.check` compares each file with its row on every poll, because a rebuild in another process can replace `derived.files`. When a night fails in that rebuild, its files are missing from the new table, so the next poll plans the night again.
- When a night also has a file that doesn't match, such as a new file or a rejected one, `FileVersions.check` reads the headers of the night's matched files and lists those files in `ready` with their rows' hashes. The new file waits 2 minutes as usual.
- STR.edf and Identification.tgt are never `unchanged`, because the planner reads STR.edf's header on every poll. A matched root file is ready at once with its row's hash.
- When the files' ctimes differ from their rows', every file is new to `FileVersions.check`, and the first two polls read every header and hash every file.
- For a rebuild, `imported` is empty.

Ingest hasn't read an `unchanged` file's header, and `UnchangedFile` omits the `edf` field, so the planner can't build a night's task from it. The planner plans only nights that have a new or changed ready file, so it never plans an unchanged night.

## Planning

`planNights(states, imported)` turns the files' readiness into a `NightPlan`. `imported` holds the versions in `derived.files`: path, size, and SHA-256.

- **A whole night waits** while any of its files waits, so ingest never imports a night from only some of its files. The night also waits until STR.edf is ready and has a record for that night. STR.edf's header names the day of its first record, and each whole record after that is the next day.
- **A night that isn't waiting is imported** when one of its ready files is new or has a different size or hash. Ingest skips a night whose files are all [`unchanged`](#files-that-are-already-imported).
- **A rejected file is left out.** Ingest imports the night without the file, so a truncated file can't block the night indefinitely. Ingest writes `files` rows only for the files it imports. When the complete file arrives later, the planner treats it as a new file, and ingest rebuilds the night's rows with it.
- **A night keeps its rows when one of its files leaves the CPAP data folder.** The rows stay until the next rebuild, which reads only what's in the folder. A rebuild fails before it drops those nights, unless `allowDroppedNights` is true ([Rebuild](#rebuild)).
- **`rewriteStrTables`** is true when STR.edf or Identification.tgt has a new ready version. Both feed the STR.edf tables.

Import starts at the first DATALOG folder, because every night comes from a DATALOG folder. STR.edf's older days feed only the STR.edf tables.

`planTasks(nights, states, days, zone)` turns the plan's nights into `NightFiles` tasks. It matches each night to its ready and rejected files in `states` by the scan's `night` field, and to its STR.edf day in `days`. A night whose STR.edf day is unused goes in `unused` instead. The machine rewrites STR.edf around noon. Until then, STR.edf's record for the night that just ended has -1 in every field, so that night reads as unused. Ingest writes `files` rows only for imported nights, so the next poll plans that night again and imports it once STR.edf records the day.

## Reading EDF files

`@airway/edf` reads the card's EDF files. BRP, PLD, SAD, and `STR.edf` are plain EDF. EVE and CSL are EDF+D, and hold annotations.

A function that can't read a file throws an `EdfFormatError`. The sections below refer to each error by its `kind`, such as `bad_field`. The error's `reason` has the details.

### Whole files

`readEdf(bytes, type, labels?)` in `@airway/edf/file` reads one whole file. `type` is the `EdfFileType` that the caller expects, such as `AIRSENSE.str`:

```ts
const { header, signals, records, samples } = readEdf(bytes, AIRSENSE.brp);
// samples["Flow.40ms"] is a Float64Array with every record's flow values.
```

- The result has the main header, the signal headers as the file declares them, the number of whole records on disk, and any warnings.
- For a signal file type, the result has `samples`: one `Float64Array` for each label in `labels`, or for each of the type's data labels when `labels` is left out. `readEdf` checks every signal of the type, whatever `labels` holds. For an annotation file type, the result has `annotations`.
- For a file that contains only a header, `readEdf` returns a result with `records` set to 0.
- `readEdf` throws one of these errors when the file doesn't match `type` or has the wrong size:
  - `format_mismatch`: the file's format differs from the type's.
  - `record_length_mismatch`: the file's record length differs from the type's.
  - `missing_signal`: the file lacks one of the type's signals. A file may declare signals that the type doesn't list.
  - `size_rejected`: `checkFileSize` rejects the file.

`readStr` and the server's `EdfFiles.read` call `readEdf`. Each function in the next sections reads one part of a file.

### Headers

An EDF file starts with a 256-byte main header, followed by a 256-byte signal header for each signal. `readHeader(bytes, size)` parses both and returns `{header, signals, size, warnings}`:

- `header` is an `EdfHeader`. It contains the main header's fields: the format, the start time on the device clock, the patient and recording fields, the header length, the declared record count, and the record length in seconds.
- `signals` lists one `EdfSignalHeader` per signal, in file order. Each one has the signal's label, unit, physical and digital ranges, and samples per record.
- `size` is `checkFileSize`'s verdict for the file's size on disk: `read`, `skip`, or `reject`. `readSignals` and `readAnnotations` take a `ReadableEdfFileHeaders`, which is a file whose verdict is `read`. The `isReadable(file)` type guard narrows an `EdfFileHeaders` to a `ReadableEdfFileHeaders`.
- `readHeader` decodes header text as UTF-8, which is how the machine writes it, and replaces an invalid byte with U+FFFD.
- `warnings` lists each inconsistency that `readHeader` found in the header and read past. A `startdate_mismatch` means the recording field's `Startdate` names a different day from the header's start date.

`readHeader(bytes, size)` parses bytes already in memory. `bytes` must hold the whole header, and `size` defaults to `bytes.length`. When `bytes` ends inside the header, `readHeader` throws `header_too_short`, with `headerBytes` set to the header's length.

The start date has a two-digit year. As EDF+ specifies, 85 to 99 mean 19xx and the rest mean 20xx.

When a field doesn't parse, `readHeader` throws `bad_field` with the field's name and text.

### Data records

After the header come the data records, back to back. Each record holds every signal's next run of samples, in header order, as little-endian int16 values. On the card, every record ends with a Crc16 sample. A BRP record holds 60 s:

```mermaid
flowchart LR
  flow["Flow.40ms<br/>1,500 samples"] --> press["Press.40ms<br/>1,500 samples"] --> crc["Crc16<br/>1 sample"]
```

`readSignals(bytes, file, labels, range)` returns one `Float64Array` per label, in physical units:

```ts
const signals = readSignals(bytes, file, ["Flow.40ms", "Press.40ms"], { fromRecord: 3, toRecord: 5 });
const flow = signals["Flow.40ms"];
```

- It reads every whole record on disk by default, including records past the header's count. The range follows `Array.slice`: 0-based, with `toRecord` excluded.
- A physical value is `physicalMin + (digital - digitalMin) × step`. A digital value outside the signal's digital range reads as NaN, because the machine writes -1 there to mean "no value".
- Signals that weren't asked for, Crc16 among them, are skipped by byte offset.
- `readSignals` and `readAnnotations` both need the file's bytes through its last record. When the bytes end sooner, as they do after a header-only read, each function throws `bytes_too_short`. `readSignals` also throws `missing_signal` for a label that the file lacks, and `range_out_of_bounds` for an invalid record range, such as one that extends past the last record.
- `readRecords(bytes, file, labels)` decodes bytes that hold only records and start at the first byte of a record. `readSignals` calls it.
- `@airway/edf/signals` has two builds, and both return the same samples, bit for bit. Node resolves the import to `signals.node.ts`, which decodes with [simdkit](https://github.com/bojanrajkovic/simdkit), a native addon that runs the loop with SIMD instructions. A browser bundle resolves it to `signals.ts`, which decodes in JavaScript, because a browser can't load the addon. `readEdf` imports `signals.node.ts` by its path, because an import inside a package doesn't go through the package's `exports`.
- `signalView(bytes, file, label)` takes the same bytes and returns a `SignalView` of the samples of the signal named `label`. A view decodes samples only when a caller calls one of its two methods. `values(from, to)` returns a stretch of samples, which it decodes with the function that `readRecords` uses. `extents(from, to, perBucket)` splits the samples into buckets of `perBucket` samples and returns each bucket's lowest and highest value. It has its own loop, which compares the samples as stored 16-bit values and converts only each bucket's lowest and highest to physical units. The waveform viewer needs two values per bucket, and with `readRecords` it would first allocate an array of every sample.

### Annotations

EVE and CSL are EDF+D files. Their records last 0 s and hold an `EDF Annotations` signal of time-stamped annotation lists (TALs). Each TAL is an onset in seconds from the file's start, an optional duration, and one or more texts:

```
+0 \x14 \x14 \0                        timekeeping TAL: no text
+1260 \x15 12 \x14 Hypopnea \x14 \0     onset 1260 s, duration 12 s
```

`readAnnotations(bytes, file)` returns `{onset, duration, label}` for every text, in record order, with labels as written, "Recording starts" included. It drops timekeeping TALs, which on the card are always `+0`. A missing or empty duration reads as 0. `readAnnotations` throws `bad_annotation`, with the record number, for a TAL that doesn't parse. It throws `no_annotations` for a file without an `EDF Annotations` signal.

### Checksums

The machine writes two kinds of checksum to the card, and `@airway/edf/checksum` checks both:

- Every record ends with a Crc16 sample, which stores the CRC-16/CCITT-FALSE of the record's other bytes as a little-endian number. `badRecords(bytes, headers)` returns the 0-based numbers of the records whose Crc16 doesn't match, and `readEdf` returns them as `badRecords`. simdkit runs once per file. For each record, it reduces the bytes that fill whole 16-byte blocks to 16 bytes, with carry-less multiply instructions. `crc16`, the table-driven CRC, then computes the CRC of those 16 bytes and continues it over the record's remaining bytes.
- Some files have a `.crc` file beside them. `companionMatches(bytes, crc)` returns whether a file matches its `.crc`. A night file's `.crc` is 8 bytes long and contains two little-endian CRC-32s, one of the file's first 256 bytes and one of the rest. Identification.tgt's `.crc` is 4 bytes long and contains one CRC-32 of the whole file. `companionMatches` returns false for a `.crc` of any other length.

The machine writes a `.crc` for only some night files, and never for `STR.edf`.

`EdfFiles.read` runs both checks on every BRP, PLD, and EVE file that ingest reads. It finds the `.crc` by replacing `.edf` with `.crc` in the file's path. A file without a `.crc` is `unchecked`. `EdfFiles.read` logs a `.crc` mismatch and the bad records' numbers at `warn`, with the file's path. The night still imports when a file has a mismatch or bad records.

```mermaid
flowchart TD
  read["NightComputation's steps read the file?"] -->|no: header-only, or a PLD outside every segment| unread["unchecked, bad_records null"]
  read -->|yes| crc["a .crc beside it?"]
  crc -->|no| none["unchecked, bad_records counted"]
  crc -->|yes| compare["companionMatches"]
  compare -->|true| match["match, bad_records counted"]
  compare -->|false| mismatch["mismatch, bad_records counted"]
```

A night is possibly corrupted when one of its files:

- doesn't match its `.crc`
- has a bad record
- failed the readiness check

`possiblyCorrupted(files, rejected)` in `@airway/derived/nights` computes the flag, and the `nights` table's `possibly_corrupted` column holds it.

## Segments

A segment is the stretch of time that one BRP file recorded. The machine sometimes starts a new BRP file in the middle of a mask-on period, so a session can hold several segments. `planSegments` builds a night's segments from the night's ready BRP and PLD files, and then builds the night's sessions:

```mermaid
flowchart TD
  night["Night: DATALOG folder"] --> brp["BRP file with records"]
  night --> skip["Header-only BRP or PLD file:<br/>header_only warning"]
  brp --> segment["Segment, numbered from 1 in time order"]
  pld["PLD file with records"] -->|"overlaps most,<br/>earlier on a tie"| segment
  pld -->|"doesn't match any segment"| loose["unattached_pld warning"]
  segment --> sessions["buildSessions: the segment's session"]
```

- A file's span starts at its header's start time on the device clock and lasts the record length times the number of whole records on disk. The record count comes from the file's size, so a file whose header undercounts still produces the full segment.
- Each BRP file with at least one record is its own segment, even when the next one starts seconds later, because the recording stops in the gap between them.
- Each PLD file with records attaches to the segment it overlaps most. Both halves of a split PLD overlap the same BRP file and attach to its segment. A PLD file starts about 1 s after its BRP file and still overlaps it almost entirely.
- `planSegments` skips a header-only BRP or PLD file and returns a `header_only` warning for it.
- For a PLD file that doesn't overlap any segment, `planSegments` returns an `unattached_pld` warning with the file's start and end. One cause is a rejected BRP file.
- The `files` row of each attached BRP or PLD file names the file's segment. `planSegments` builds segments only from BRP and PLD files.

`Segmenter.build(input)` runs `planSegments`. The `Segmenter.build` span records the night, the number of segments, sessions, and warnings, and whether the sessions are approximate. Each warning becomes an `ingest.segment_warning` span event with its kind and the file's path. The event for an unattached PLD file also records the file's start and end. `Segmenter.build` logs each warning at `warn` with the night.

## Sessions

A session is one mask-on period. `buildSessions` in `@airway/derived/sessions` builds a night's sessions from `STR.edf` and the night's BRP segments:

1. Each used `STR.edf` slot is a session with `source = str`. Its times are the slot's minutes since noon on the device clock, converted with the home zone's winter offset ([Configuration](configuration.md#the-cpaps-clock)). A slot 0 with a mask-off but no mask-on starts at noon. `buildSessions` skips a slot whose mask-on and mask-off are the same minute, because the period lasted under a minute. That night's session count then can't match `MaskEvents`.
2. Each BRP segment joins the `str` session it overlaps most, allowing 60 s on either side, because `STR.edf` keeps whole minutes.
3. `STR.edf` has only 10 slots, but `MaskEvents` counts every period. Segments that don't match a slot join their neighbor when the gap is 90 s or less, and each run becomes a session with `source = derived`.
4. Sessions are numbered from 1 in time order. A night is flagged approximate when its session count differs from `MaskEvents / 2`.

The 90 s join can't be exact: the machine starts new BRP files inside one period, and some gaps between files are longer than some short mask-off breaks. The approximate flag tells the reader when the counts disagree.

`assignEvents` puts each event in the session that contains it, allowing 60 s on either side. An event outside every session goes to the nearest one and is marked `outside_mask_on`, so the sessions' counts add up to the night's total. On a night without sessions, `assignEvents` leaves each event's session empty.

## STR.edf

`STR.edf` is the machine's daily summary, with one 86,400 s record per day. `readStr(bytes)` reads it into one `StrDay` per record, oldest first. `StrDay` is defined in `@airway/derived/str`, because the synthetic data generator builds the same days from its model.

- A day's date is the header's start date plus the record's index. When the `Date` signal disagrees, `readStr` returns a `date_mismatch` warning with both dates, and the caller logs it.
- `readStr` also returns the numbers of the records whose Crc16 doesn't match, as `badRecords`, and the caller logs them. `possiblyCorrupted` looks only at a night's BRP, PLD, and EVE files, because `STR.edf` covers every night.
- A day is unused when `OnDuration` is -1. The machine writes -1 for every other signal that day too, so an unused day has only its date.
- A used day has its `nights` column values, its S.* settings by name, `MaskEvents`, and the 10 `MaskOn` and `MaskOff` slots. Values are physical, rounded to their signal's step, and null where the machine wrote -1. The slots stay minutes since noon on the device clock, with NaN for an unused slot, because `buildSessions` converts them with the home zone's winter offset.

`STR.edf` covers months before the first DATALOG folder, so `readStr` returns every day. Each consumer picks the days it needs.

## STR.edf tables

`StrWriter.write(client, schema, input)` replaces the tables below in one transaction, inside a `StrWriter.write` span. If a statement fails, the transaction rolls back and the previous rows stay in place. Call `StrWriter.write` when the plan reports `rewriteStrTables` and both STR.edf and Identification.tgt are ready.

- **`daily_usage`** has a row for every STR.edf day from the first used day on. `StrWriter.write` inserts STR.edf's usage for each used day, including one with no DATALOG folder, and 0 hours for each unused day.
- **`settings_changes`** also starts on the first used day (see [Settings changes](#settings-changes)).
- **`device`** holds the serial and model. `Identification.read()` reads them from Identification.tgt's `#SRN` and `#PNA` lines, and checks the file against Identification.crc. The check is `unchecked` when Identification.crc is missing. When either line is missing, `read()` throws an error whose message includes the missing key.
- **`files`**: STR.edf's row is `unchecked`, with `bad_records` set to the number of records whose Crc16 doesn't match. Identification.tgt's row records the result of the Identification.crc check, and Identification.crc's row is `unchecked`. Deleting a night's rows leaves these rows in place, because their `night` is null.

`StrWriter.write` logs STR.edf's bad records and `date_mismatch` warnings at `warn`.

`StrWriter.checkHistory(client, schema, str)` returns how many `nights` rows are older than STR.edf's first used day, and logs a `warn` when there are any. Nights older than STR.edf's first used day mean that STR.edf restarted its history, after a new SD card or a machine reset. `StrWriter.write` then rebuilds `daily_usage` from the new STR.edf, which deletes the usage of the days before the restart.

## Settings changes

`settingsChanges(days, from)` in `@airway/derived/settings` turns `STR.edf`'s days into `settings_changes` rows. It compares each used day's S.* settings with the previous used day's, and returns a row for each setting that changed. Only days on or after `from` get rows. Ingest passes STR.edf's first used day as `from`.

The comparison skips unused days and includes days with no DATALOG folder, so the row for a change made on a day with no folder is dated that day. `settingsChanges` names four settings: `min_pressure`, `max_pressure`, `epr_level`, and `ramp_time`. The rest keep their S.* label.

## Events

EVE files hold the events that the machine scored, such as apneas and hypopneas. `EventScorer.score(input)` reads a night's EVE files, turns their annotations into `events` rows, builds the night's `nights` row, and runs the AHI (apnea-hypopnea index) check:

```mermaid
flowchart LR
  eve["EVE files"] --> read["readEdf"]
  read --> toEvents
  sessions["Segmenter.build's sessions"] --> toEvents
  toEvents --> rows["events rows"]
  rows --> nightRow
  day["STR.edf day"] --> nightRow
  nightRow --> night["nights row and AHI check"]
```

`toEvents(night, files, sessions)` does the conversion:

- Label matching ignores case. "Obstructive Apnea", "Central Apnea", "Apnea", "Hypopnea", and "Arousal" map to their event types. `EVENT_LABELS` in `@airway/contract/derived/values` defines these labels, and the synthetic generator writes the same labels. `toEvents` drops "Recording starts" and turns any other label into an `other` event, with the original text in its `label`.
- An onset marks the event's end, so an event starts at its onset minus its duration. The machine doesn't time hypopneas and arousals, so it writes a duration of 0 for them. `toEvents` stores that 0 as a null `duration`, and those events start at their onset.
- `toEvents` merges the events from all of a night's EVE files in time order, and `assignEvents` places each event in a session.

`EventScorer.score` then calls `nightRow` ([Scoring](scoring.md#night-rows)) with the rule set that `ruleSetFor` picks from the patient's birth date. The `EventScorer.score` span records the night, the number of EVE files, the number of events, and `ahi_check`. For each unknown label in a file, `EventScorer.score` adds one `ingest.unknown_event_label` span event and writes one `warn` log. Both include the label, the file's path, and how many times the label appears in that file. An AHI mismatch adds an `ingest.ahi_mismatch` span event and a `warn` log. Both include airway's AHI in tenths, and the machine's AHI when STR.edf records an AHI for that night.

An EVE file that fails to read or parse fails the night, because the AHI check would be wrong for a night with only some of its events. The failure adds an `ingest.event_file_failed` span event and an `error` log with the file's path and the error's kind.

Ingest skips CSL files, which hold the machine's Cheyne-Stokes respiration periods. Before ingest can read CSL files, airway needs a sample CSL file that contains a period, and `EventType` needs a member for those periods.

## Samples

The samples table stores the PLD signals listed in `PLD_SAMPLE_COLUMNS`, one row every 2 s, in the machine's units. `SampleReader.read({ night, zone, segments })` reads every PLD file attached to the night's segments and returns one `SampleBlock` per file:

- `segment` and `session` identify the segment that the PLD file belongs to.
- `ts` holds each row's time in milliseconds since the Unix epoch. The first row's time is the start time in the file's header. `SampleReader.read` reads that time as device-clock time in the home time zone. Each later row is `PLD_SAMPLE_SECONDS` after the row before it.
- `signals` holds one `Float64Array` per samples column, keyed by column name. `toSamples` rounds each value to the step in its signal's header, as `readStr` does. It rounds a whole column in one call to `roundAll`, which runs a simdkit plan and returns the same bits as `round`. NaN marks a value that the machine didn't record.

A block stores its rows as columns, so a worker can transfer the arrays to the main thread without copying them. `SampleReader.read` returns one block for each half of a split PLD file, both in the same segment. The second block's first row is 2 s after the first block's last row.

The `SampleReader.read` span records the night, the number of PLD files, and the number of rows. `EdfFiles.read` reads each file in its own span. If any PLD file fails to read, the night fails. The error includes that file's path.

## Breaths

`BreathReader.read({ night, zone, segments })` detects the breaths in each segment's BRP flow and returns one `BreathBlock` per file. The filter, thresholds, and detector come from a breath-detection prototype. In the prototype, they produced a breath rate that matched the machine's respiratory rate. `BreathReader.read` detects the breaths in each BRP file separately.

```mermaid
stateDiagram-v2
  [*] --> None
  None --> In: flow ≥ +0.01 L/s
  None --> Out: flow ≤ −0.01 L/s
  Out --> In: flow ≥ +0.01 L/s / onset at the zero crossing, if ≥ 1.0 s after the last onset
  In --> Out: flow ≤ −0.01 L/s / out-breath starts at the zero crossing
```

- `FlowFilter` smooths flow with a centered 5-sample moving average. It averages the digital values and then converts the average to L/s, as the prototype does. At a file's ends, the window shrinks to the samples that exist. Two simdkit plans do the arithmetic. Their steps run in a fixed order, because a different order rounds some values differently. A `FlowFilter` writes into two arrays that it keeps between calls, so each call overwrites the array that the previous call returned. Each ingest worker builds one `BreathReader`, which builds one `FlowFilter`.
- `detectBreaths` starts a breath at the zero crossing where flow rises from below −0.01 L/s to above +0.01 L/s. `detectBreaths` skips an onset that comes less than 1.0 s after the previous accepted onset, so the earlier breath continues through it.
- A breath lasts until the next one starts, so a pause belongs to the breath before it. `detectBreaths` drops the flow before a file's first onset. It also drops the file's last breath, because that breath has no end.
- `amplitude` is the breath's peak-to-trough flow in L/s. `inspiratory_volume` is the trapezoid integral of positive raw flow from the onset to the out-breath's zero crossing, in litres. `detectBreaths` finds the onset and the zero crossing in the smoothed flow. Integrating the smoothed flow instead would lower volumes, because the moving average mixes the negative flow around each crossing into the in-breath. `toBreaths` rounds `amplitude` and `inspiratory_volume` to the flow signal's decimals.
- `ts` stores each onset in milliseconds since the Unix epoch, and `duration` stores each breath's length in seconds.

A block stores its rows as columns, like a `SampleBlock`. The `BreathReader.read` span records the night, the number of BRP files, and the number of breaths. If any BRP file fails to read, the night fails, and the error includes that file's path.

## Night task

`NightComputation.compute(task)` computes everything that ingest writes for one night. Its input, a `NightFiles`, contains:

- the night
- the home time zone
- the night's STR.edf day
- the night's ready BRP, PLD, and EVE files
- the night's BRP, PLD, and EVE files that the readiness check rejected
- the night's ready `.crc` files, which `NightComputation.compute` ignores

`NightComputation.compute` reads only the ready files, so a worker thread without database pools can run it.

```mermaid
flowchart LR
  task[NightFiles] --> segments["Segmenter.build:<br/>segments and sessions"]
  segments --> events["EventScorer.score:<br/>events and scoring"]
  events --> samples["SampleReader.read"]
  samples --> breaths["BreathReader.read"]
  breaths --> result[NightResult]
```

`NightComputation.compute` runs the steps in that order and times each one with `performance.now()`. A `NightResult` contains:

- the segments and sessions
- the scored events
- the sample and breath blocks
- a [checksum](#checksums) check for every ready BRP, PLD, and EVE file
- the seconds each step took

`possiblyCorrupted(result.checks, task.rejected.length)` computes a night's `possibly_corrupted`.

If a step fails, `NightComputation.compute` throws that step's error. When airway can't read or parse a file, the error's `path` is that file's path.

Structured cloning can't copy Temporal values, so the sending thread serializes the config, tasks, and results with contract's superjson `transformer`. `encodeNight` serializes everything in a result except the sample and breath blocks.

Structured cloning copies the blocks' typed arrays directly. `encodeNight` lists the arrays' buffers, so the sender can transfer the buffers instead of copying them. `decodeNight` rebuilds the result on the main thread.

Structured cloning copies an `Error`'s message, stack, and cause, but it drops the error's class and other properties, such as `kind` and `path`. When a night fails, the worker therefore catches the error and returns a `NightFailed`. This plain object contains the error, the error's kind in `reason`, and the failing file's path in `path`.

## Night workers

`NightWorkers.compute(task)` runs `computeNight` for one night in a worker thread. The threads come from piscina, a worker pool library. Because worker threads compute the nights, a long import never blocks HTTP requests. `NightWorkers.start()` starts the first thread. At shutdown, the server stops the threads after it closes the listener and before it closes the database pools.

```mermaid
sequenceDiagram
  participant Main as main thread
  participant Worker as worker thread
  Main->>Main: NightWorkers.compute span, serialized task, traceparent
  Main->>Worker: { kind: night, task, traceparent }
  Worker->>Worker: computeNight span, NightComputation.compute
  Worker-->>Main: encodeNight result, buffers transferred
  Main->>Main: decodeNight, record metrics
```

- `NightWorkers` starts one thread immediately and adds threads, up to `AIRWAY_INGEST_WORKERS`, when tasks are waiting. A thread beyond the first stops after it has been idle for 60 s. With its default idle timeout of 0, piscina would stop that thread as soon as the thread went idle, and then start another for the next task. Each new thread loads the worker bundle and the telemetry preload again. In `workerData`, `NightWorkers` sends each worker only the config fields that the worker reads. Each worker builds its logger and its `NightComputation` once, from those fields.
- After the server starts the first thread, it runs a warm-up task, which checks that a worker can load the bundled `dist/night-worker.js`. `/readyz` returns 503 with `night_workers_not_ready` until a worker returns `"ready"` for the warm-up.
- Each worker logs through its own root logger, which binds `thread` to the worker's thread ID. Each module in the worker adds its own `module` field, as it does on the main thread.
- Workers wait for tasks with `Atomics.waitAsync` (`atomics: "async"`). A blocking wait would freeze an idle worker's event loop and stop its telemetry from exporting.
- Workers run at a lower priority (`niceIncrement: 10`), so the main thread's requests run first when the CPUs are busy.
- `NightWorkers.compute` never rejects. The importer starts computing nights before it's ready to write them, so a night can fail before the importer awaits its promise. If that promise rejected, Node would stop the process on the unhandled rejection. When a night fails, the promise resolves to a `NightFailed`. Its `reason` is `worker_failed` if the worker crashed during the task.
- When a worker fails outside a task, for example because it can't load, `NightWorkers` logs the failure at `error` level.
- `compute` records each night's duration and queue wait on the main thread ([Observability](observability.md#metrics)).

## Night writes

`writeNight(client, schema, { task, result })` replaces one night's rows in one transaction, inside a `writeNight` span. It sets `search_path` to `schema` for the transaction, so the same code writes `derived` and `derived_next`.

1. It deletes the night's `nights` row, and the delete cascades to the night's rows in the other tables.
2. It inserts the `nights` row, then the sessions, segments, and events, each table in one `unnest` statement.
3. It inserts the night's `files` rows. Each BRP and PLD row stores its segment number. Header-only files, PLD files outside every segment, EVE files, and `.crc` files have a null segment.
4. It COPYs the samples and breaths through `pg-copy-streams`.

If a statement fails, the transaction rolls back and the night keeps its previous rows.

- **`arrived_at`** is the newest ctime among the night's ready files, `.crc` files included. It comes from the files on disk, so a rebuild doesn't change it. The planner plans a night only when one of its ready files is new, so every planned night has at least one ready file.
- **`possibly_corrupted`** is `possiblyCorrupted(result.checks, task.rejected.length)`.
- **Checksums**: `writeNight` copies `checksum` and `bad_records` from `result.checks` into each BRP, PLD, and EVE row. A `.crc` row has `checksum` set to `unchecked` and a null `bad_records`.

`copy.ts` encodes each sample and breath block as tuples in Postgres's [binary COPY format](https://www.postgresql.org/docs/current/sql-copy.html), in the column order that `SAMPLE_COLUMNS` and `BREATH_COLUMNS` list. `binaryCopy` yields the format's header, then a table's blocks, then the format's trailer. Binary rows load faster than COPY text, because text makes the main thread format every number and timestamp as a string and makes Postgres parse each one back. Postgres stores each double exactly as the worker rounded it, so a stored `leak` of 0.4 matches `leak = 0.4`. `copy.ts` writes NaN as null. A null field is shorter than a double, so a block's rows all have the same size only when the block has no NaN. `copy.ts` fills such a block's buffer with copies of one row's constant bytes, and then one simdkit plan run per column writes that column's field into every row. `copy.ts` encodes a block with a NaN one row at a time.

`writePercentiles(client, schema, nights)` recomputes the [period percentiles](data-model.md#period-percentiles) of the weeks and months that `nights` fall in, or of every week and month when `nights` is `all`. It runs one transaction in a `writePercentiles` span. A poll calls it once, after the night writes. A night and its percentiles commit in separate transactions, so a query can briefly return a new night before its week's and month's percentiles are recomputed.

## Import pass

`Importer.importFolder(target, logger)` runs one import pass over the CPAP data folder. `target.schema` decides what kind of pass runs:

| | `derived` (a poll) | `derived_next` (a [rebuild](#rebuild)) |
|---|---|---|
| Nights planned | Nights whose files differ from `target.imported`, the rows of the `files` table | Every night with ready files |
| When a new file version counts as first seen | `target.now`, the poll's start time | The file's `lastChanged` time |
| Percentiles | Recomputed on `target.client`, for every week and month when `target.state.percentilesDue` is true, and otherwise for the weeks and months of the committed nights | Filled for every week and month, on several connections from `target.pool`, after the indexes are built |

- `importFolder` runs up to 4 writers at the same time. For each night, a writer takes a connection from `pool`, writes the night, and releases the connection. When a connection drops, only the night on that connection fails. When the pool can't provide a connection, that writer stops, and the other writers take the remaining nights. If every writer stops, a poll adds the remaining nights to `failed`, and a rebuild throws `RebuildStopped`. Each night commits in its own transaction, so the order of the writes doesn't matter.
- A rebuild's index, foreign key, and percentile statements also run on connections from `pool`. Every other statement runs on `client`, the session that holds the advisory lock. When that session ends while nights are loading, for example because Postgres restarts, each writer stops after its current night. The writers stop because another process can then take the lock and write to the same tables. A rebuild then throws `RebuildStopped`, and a poll fails at its next statement on `client`.
- `importFolder` keeps at most twice `AIRWAY_INGEST_WORKERS` nights computing or waiting for their write, and starts the next night's compute when a writer takes a night. Computes finish faster than writes. Without the cap, every result reaches the main thread early, and the main thread spends its time decoding results and collecting garbage instead of driving the writes.
- When a night's compute or write fails, `importFolder` logs the error and its kind at `warn`, lists the night in `failed`, and continues with the other nights. Ingest writes `files` rows only for nights that commit, so the next poll plans the failed night again.
- When STR.edf isn't ready, a pass stops after the readiness check, before it writes anything. A rebuild then fails with `str_not_ready`.
- A process can stop after it commits a night and before it recomputes the percentiles of that night's week and month. `state.percentilesDue` is therefore true when a process starts. While it's true, a poll that finds STR.edf ready recomputes every period, even when all the nights are already imported. A successful recompute sets `percentilesDue` to false, and a failed one sets it to true. On a year of synthetic nights, recomputing every period takes about 2.4 seconds.
- A poll skips `writePercentiles` when `state.percentilesDue` is false and the list of committed nights is empty.
- A failure in any of these steps ends the pass, and `importFolder` throws the step's error:
  - scanning the folder
  - reading STR.edf or Identification.tgt
  - `writePercentiles` in a poll
  - a rebuild's load, which throws `RebuildStopped` when it stops early
  - a rebuild's index, foreign key, or percentile statements
  - `StrWriter.write`
  - `StrWriter.checkHistory`
- When one of a rebuild's parallel statements fails, `importFolder` waits for the others to finish before it throws. It waits because the rebuild drops `derived_next` after a failure, and the other statements still use that schema.

`ImportSummary` counts the nights planned and committed, lists the nights that failed, and includes the count that `StrWriter.checkHistory` returns. That count is null when STR.edf isn't ready, because the planner then holds back every night.

The pass runs in an `Importer.importFolder` span with `airway.ingest.nights_planned`, `airway.ingest.nights_unused`, `airway.ingest.nights_committed`, and `airway.ingest.nights_failed`. When at least one night failed, the span's status is error and its `error.type` is `nights_failed`. `importFolder` reads STR.edf in an `Importer.readStrFile` span. `importFolder` logs the unused nights at `debug`. [Observability](observability.md#metrics) lists the metrics that `Importer` records.

## Polling

Polling is the second phase of ingest's loop ([Startup](#startup)). The first poll runs as soon as startup finishes. Each later poll starts 5 minutes after the previous one ends, or 10 seconds after a skipped one, so polls never overlap. `Poller.poll()` runs one poll.

```mermaid
flowchart TD
  timer[the loop's timer fires] --> lock{try the advisory lock}
  lock -- held elsewhere --> skipped[skipped: log at debug]
  lock -- taken --> meta{read derived.meta}
  meta -- another version --> mismatch[version_mismatch: log at warn]
  meta -- missing or no row --> empty[derived_empty: log at warn]
  meta -- this version --> files[read the files rows]
  files --> pass[importFolder into derived]
  pass -- error --> failed[failed: log at warn]
  pass -- STR.edf not ready --> waiting[waiting: log at debug]
  pass -- a night failed --> failed
  pass -- every night committed --> ok[ok: record last_success]
  skipped --> retry[schedule the next poll in 10 seconds]
  empty --> startup[go back to the starting phase with no wait]
  mismatch & failed & waiting & ok --> next[schedule the next poll in 5 minutes]
```

- Each poll takes the lock with `withAdvisoryLock` in try mode, on a client from the write pool. When a rebuild or a notes migration holds the lock, the poll ends with the outcome `skipped`, and the loop polls again 10 seconds later. The startup notes migration holds the lock for a few milliseconds while the first poll runs, so without the 10-second retry, a restart would delay the first import by 5 minutes.
- With the lock held, the poll reads `derived.meta` through `readMeta`. When `derived.meta` stores a different `derived_version`, the poll ends as `version_mismatch` and skips the import. The check matters during a rolling update. The old pod keeps polling for a few seconds after the new pod swaps in its rebuild. Without the check, the old pod would write rows scored by the old code. When `meta` is missing or has no row, the poll ends as `derived_empty`. The loop then goes back to the starting phase, and the next pass rebuilds `derived`. Both outcomes leave `last_success` unchanged.
- The poll reads `imported` from the `files` table on the client that holds the lock. It passes the poll's start time as `now`, so the 2-minute readiness wait for a new file version starts at the poll that first scans it. The `Poller` creates one `PollState`, which holds `seen` and `percentilesDue`, and every poll reuses it.
- A poll succeeds when STR.edf is ready and `importFolder` returns a summary with an empty `failed` list. An idle poll, where every ready file is already imported, also succeeds. A poll that finds STR.edf not ready ends as `waiting`, because the planner defers every night until STR.edf is ready. After a successful poll, the poller records the poll's start time in the `airway.ingest.last_success` gauge. While STR.edf stays unreadable, the gauge's value falls further behind the current time.
- The poller logs a warning when `nightsBeforeStr`, the count of nights older than STR.edf's first used day, is above 0 and differs from the last poll's count. A rebuild doesn't reset the last count.
- When a step throws, for example because a query fails or STR.edf can't be read, `Poller.poll` logs "poll failed" at `warn` with the error and returns the outcome `error`. The loop polls again 5 minutes later.
- The poll runs in a `Poller.poll` span with `airway.ingest.poll.outcome` set to `ok`, `failed`, `waiting`, `skipped`, `version_mismatch`, or `derived_empty`. `importFolder` sets the night-count attributes on its `Importer.importFolder` span, which is a child of `Poller.poll`. When a night fails, `Poller.poll` sets the span's status to error and its `error.type` to `nights_failed`. When a step throws, `Poller.poll` sets the status to error, `error.type` to the error's kind, and `airway.ingest.poll.outcome` to `failed`. The span of any other poll ends with an unset status, because `waiting`, `skipped`, `version_mismatch`, and `derived_empty` are expected states.
- Each poll logs through a child logger with a `poll` number that counts up from 1 and keeps counting after a rebuild. Skipped, waiting, and idle polls log only at `debug`.

## Rebuild

`Rebuilder.run({ allowDroppedNights, lockTimeout })` builds every derived table again from the CPAP data folder. The [rebuild command](#rebuild-command) calls it. The server also calls it at [startup](#startup) when `derived` is missing or empty, or when `DERIVED_VERSION` has changed. Queries keep reading `derived` while the rebuild loads `derived_next`, and the rebuild swaps the two schemas when the load finishes.

The rebuild holds airway's advisory lock for its whole run. `withAdvisoryLock(pool, mode, fn)` in `db/lock.ts` takes the lock on one pooled client and runs `fn` with that client, and the rebuild holds that client until it finishes. The rebuild also writes nights, builds indexes, adds foreign keys, and fills the percentiles on other pooled connections. It releases the lock after all of those statements finish. A poll uses try mode and skips when another session holds the lock. A rebuild uses wait mode and gives up after `lockTimeout`. Notes migrations take the same lock.

```mermaid
sequenceDiagram
  participant R as rebuild
  participant P as Postgres
  participant Q as API query
  R->>P: advisory lock (wait)
  R->>P: scan, count dropped nights
  R->>P: create derived_next, load nights, build indexes
  R->>P: add foreign keys, fill percentiles, finish the import, write meta
  Q->>P: select from derived (old tables)
  R->>P: rename derived to derived_old, derived_next to derived
  Q-->>P: finishes on the old tables
  R->>P: drop derived_old (waits for Q)
  R->>P: advisory unlock
```

1. It scans the folder and counts the nights in `derived` whose DATALOG folder is missing. When the count is above 0 and `allowDroppedNights` is false, it fails with `nights_dropped`. Ingest keeps a night's rows after its files leave the folder ([Planning](#planning)), so without this check a rebuild would delete every night whose folder is gone. The check runs first, so a rebuild with dropped nights fails within seconds.
2. It drops any `derived_old` or `derived_next` that a crashed rebuild left behind, and creates `derived_next`'s tables with `derivedTables`. The rebuild adds the indexes and the foreign keys after the load. Building an index over the loaded rows costs less than updating it on every insert, and checking every row's key in one pass costs less than checking each row as it's inserted. `writeNight`'s delete relies on the keys to cascade to `samples` and `breaths`. During a rebuild, that delete runs against empty tables, because a rebuild writes each night once.
3. It calls `importFolder` with `derived_next` as the target's schema. `importFolder` then loads every night that has ready files. A file whose `lastChanged` time is more than 2 minutes old is ready at once. The rebuild leaves out a night with a newer file, and the next poll imports it.
4. After the load, `importFolder` builds the indexes, adds the foreign keys, and fills `period_percentiles` on pooled connections, in an `Importer.finishTables` span. Two sequences run at the same time:
   - **`samples`**: it builds the table's 4 indexes at the same time. Then it adds the table's foreign key while 3 `rebuildPercentilesPart` statements fill the percentiles.
   - **The other tables**: it adds the `files` key and the `breaths` key, and then builds the `breaths` and `events` indexes, one statement at a time.

   Postgres's locks set this order. An index build and a foreign key on the same table can't run at the same time, and neither can two foreign keys that reference `segments`. The percentile statements scan `samples` by night, so they start after the `samples` indexes exist. The step uses up to 5 pooled connections. Then `importFolder` rewrites the STR.edf tables.
5. `checkImport(summary)` fails the rebuild with `str_not_ready` when STR.edf wasn't ready, and with `nothing_imported` when it planned nights but none committed. Swapping in either import would leave the tables empty. The machine rewrites STR.edf around noon, so a rebuild that starts around noon fails, and the next rebuild succeeds.
   When the check passes, the rebuild writes the `meta` row with `DERIVED_VERSION`, `DERIVED_SCHEMA_HASH`, and the build time.
6. One statement renames `derived` to `derived_old` and `derived_next` to `derived`. A query that's already running keeps its locks on the old tables and finishes there. A query that starts after the swap reads the new tables, because the API and agent pools look tables up through `search_path=derived`.
7. It drops `derived_old`. The drop waits until the primary's queries on the old tables finish. It doesn't wait for queries on a standby, so the standby can cancel a long query, which then fails with an [`unavailable`](query.md#errors) error. The API pool's statement timeout ends its queries within 10 s, and the agent pool's ends its queries within 15 s. A session without a timeout, such as psql, can delay the drop and keep the lock held longer. When the drop fails, the rebuild logs a warning and still succeeds. The next rebuild drops `derived_old`.

The rebuild continues when a night fails to compute or commit. The failed night has no `files` rows, so the next poll imports it.

The rebuild fails when the load stops early, because every writer stopped or because the session that held the advisory lock ended. If the rebuild swapped in the incomplete tables, queries would return no data for the missing nights until a poll imported them.

When any step before the swap fails, the rebuild drops `derived_next`, and `derived` keeps serving. If that drop fails too, the rebuild logs a warning, and the next rebuild drops `derived_next`.

When a step fails, `Rebuilder.run` rethrows that step's error. It throws a `RebuildRefused` when a check stops the rebuild or the lock wait times out. The `kind` of a `RebuildRefused` is `nights_dropped`, `str_not_ready`, `nothing_imported`, or `lock_unavailable`. When the load stops early, the error is a `RebuildStopped`, and its `kind` is `rebuild_stopped`. The `Rebuilder.run` span records the outcome and the night counts.

### Rebuild command

`RebuildCommand.run(argv)` calls `Rebuilder.run` when you start a rebuild from the command line with `node dist/main.js rebuild` ([Operations](operations.md#rebuild-by-hand)). It accepts one flag, `--allow-dropped-nights`, which it passes to `Rebuilder.run`. It waits up to 5 minutes for the lock, which is long enough for a poll to finish. A startup rebuild can hold the lock longer. When it does, the command fails with `lock_unavailable`, and you can run it again once the startup rebuild finishes.

It resolves to an exit code:

| Code | Meaning | What it logs |
|---|---|---|
| 0 | The swap succeeded | "rebuild counts" with the new tables' counts and `failedNights`, the number of nights that failed to import. The next poll retries those nights |
| 1 | The rebuild failed | "rebuild failed" with the error. For `nights_dropped`, the error includes how many nights the rebuild would delete. For `rebuild_stopped`, the error includes the number of nights that no writer took and whether the rebuild lost the advisory lock |
| 2 | `argv` contains a flag other than `--allow-dropped-nights` | "invalid arguments" with the usage line |

The command logs JSON through airway's logger. Pipe the output through `pino-pretty` to read it. `countDerived(client, schema)` computes the counts in one query:

- nights, segments, and sessions
- nights whose session count equals `expected_sessions`
- the sum of `events_outside_mask_on`
- the number of nights for each `ahi_check` value and of files for each `checksum` value, including 0 for a value with no rows
- files with `bad_records` above 0

Each count is an integer tally, so it's safe to print from real data.

## Startup

`IngestLoop` runs ingest's loop, which has two phases. The starting phase decides whether `derived` needs a rebuild and rebuilds it if so. The polling phase runs the polls ([Polling](#polling)). `IngestModule` builds the `IngestLoop`. The server starts the `IngestLoop` when it starts the notes migrations ([Server](server.md#startup-and-shutdown)). The loop runs in the background, so the HTTP listener accepts requests and `/healthz` responds during the rebuild. `/readyz` calls `notReady()` on the `IngestLoop`.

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

Each pass of the starting phase reads `derived.meta` with `readMeta` and calls `decideStartupRebuild(meta, DERIVED_SCHEMA_HASH)`:

| `derived.meta` | Decision | Queries during the rebuild |
|---|---|---|
| the image's `derived_version` | `none` | no rebuild runs |
| missing | `rebuild`, reason `missing` | not served |
| no row | `rebuild`, reason `empty` | not served |
| another version, same schema hash | `rebuild`, reason `version_differs` | served from the old tables |
| another version, another schema hash | `rebuild`, reason `version_differs` | not served |

The stored version can be newer or older than the image's, so startup also rebuilds after a rollback. `DERIVED_SCHEMA_HASH` is a SHA-256 of the SQL from `derivedTables`, `derivedIndexes`, and `derivedKeys`. Two versions with the same hash have the same tables, so the new image's queries can read the old tables while the rebuild runs. Until the swap, those queries return the numbers that the old version computed. The hashed SQL includes the check constraints, so adding an enum value changes the hash.

The startup rebuild runs on the write pool with `allowDroppedNights` false, and it waits up to 5 minutes for the lock. A failed pass logs a warning, waits 2 minutes, and decides again. Startup retries every failure this way:

- `str_not_ready`: a rebuild that starts within 2 minutes of new files arriving fails, and the next pass finds the files ready.
- `lock_unavailable`: another session held the lock for 5 minutes.
- `rebuild_stopped`: the write pool couldn't provide a connection to any writer, or the session that held the lock ended. The next pass starts the rebuild over.
- `nights_dropped` and `nothing_imported`: a person has to fix the cause. Once `airway rebuild --allow-dropped-nights`, or any other rebuild, swaps in tables at the image's version, the next pass decides `none`.

When a poll ends as `derived_empty`, the loop goes back to the starting phase with no wait. The next pass decides again and rebuilds.

Ingest is ready whenever queries can read `derived` on the primary. They can read it in the polling phase, and during a rebuild if the old tables have the image's schema. Otherwise, `/readyz` reports one of two reasons:

- `derived_rebuilding`: the loop is deciding or rebuilding. The loop enters this state as soon as a poll finds `derived` empty.
- `derived_blocked`: the last starting pass failed. `reason` is the failed span's [`error.type`](observability.md#traces), such as `str_not_ready`, `unavailable`, or `DatabaseError`.

Disposing the `IngestLoop` cancels the next pass and waits for the pass in flight.

Each starting pass runs in an `IngestLoop.startUp` span, which sets `airway.ingest.startup.decision` (`none` or `rebuild`) and, for a rebuild, `airway.ingest.startup.reason`. The `Rebuilder.run` span is a child of `IngestLoop.startUp`.
