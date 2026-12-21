# Notes

This page describes what notes and findings store and how they're added and edited.

A note is text about one or more nights. It might record a procedure, a sleep study, or a new mask. A finding is a note that also stores the query it came from and that query's results, so you can check the conclusion again after the scoring rules change.

## Tables

Notes live in the `notes` Postgres schema, which is separate from the rebuildable `derived` schema. Only `@airway/contract/notes/schema` defines the tables, and it defines them with Drizzle.

```mermaid
erDiagram
  notes ||--o| findings : "a finding note has"
  short_links ||--o{ findings : "queried by"
  findings ||--o{ finding_snapshots : "one per derived_version"
  short_links ||--o{ query_history : "run as"
```

| Table | One row per | Holds |
|---|---|---|
| `notes` | Note | Its nights, how precisely they're known, an optional time range, the category, a Markdown body, and who wrote and last edited it |
| `findings` | Finding note | The short code of the query that the finding came from |
| `finding_snapshots` | Finding and `derived_version` | The result rows, capped at 200 rows or 25,000 characters like agent results, and when the query ran |
| `short_links` | Short code | A canonical builder spec or a SQL statement |
| `query_history` | Explicit query run | The short code, who ran it and from where, when, the row count, and whether the result was truncated |

Deleting a note sets `deleted_at`. The note's rows, including a finding's rows in `finding_snapshots`, stay in the database, so the delete can be undone. airway never deletes query history.

An author is stored as three columns: the email and name from the verified identity, and the channel, which is `web` or `mcp`. The email and name are copied when the row is written, so a note shows the name that its author had at that time. An edit overwrites the note and records `updated_at` and the editor, so only the latest version is stored.

### Constraints

Text columns with a fixed set of values use CHECK constraints rather than Postgres enums, so adding a value is a one-line migration. The constraints also enforce:

- A note's dates match its precision. A month is stored as its 1st and a year as 1 January, so sorting and range filters work.
- The last night is on or after the first.
- Only a note dated to the day can have a time range, and the range has both ends, in order.
- A body has some text other than spaces, and at most 32,000 characters.
- `updated_at` and the editor are set together.
- A short link stores either a spec or SQL, and its kind says which of the two it stores.
- A finding references a note in the `finding` category. `findings` has its own `category` column, which is always `finding`, and the foreign key is on `(note_id, category)`. A finding note can't move to another category while its finding exists.

### Times and dates

Timestamps are `timestamptz` and nights are `date`. Drizzle's node-postgres driver sends its own type parsers with every query, and they return both types as text. They override the pool's parsers, so the pool's Temporal conversion never runs for Drizzle queries. `notes/columns.ts` defines two custom column types. One turns `timestamptz` text into a `Temporal.Instant`, and the other turns `date` text into a `Temporal.PlainDate`.

## Inputs

`@airway/contract/notes/inputs` defines the zod schemas that the note procedures and MCP's note tools accept as input. The file imports only zod and airway's own modules, so the web app can run the same schemas in the browser. `@airway/contract/notes/api` re-exports them and adds `ListHistory` and `HistoryEntry`, which drizzle-zod builds from `query_history`. A type test in `packages/contract/tests/notes/api.test.ts` checks that `AddNote` is assignable to the `notes` table's insert type, so `typecheck` fails when a column's type changes and `AddNote` still has the old one.

| Schema | Taken by |
|---|---|
| `AddNote` | `notes.add`, `add_note` |
| `UpdateNote` | `notes.update`: the note's ID plus the fields that change |
| `NoteId` | `notes.get`, `notes.delete`, `notes.restore`, `findings.get`, `findings.runNow` |
| `ListNotes` | `notes.list`, `list_notes`: an optional night range and category |
| `SaveFinding` | `save_finding`: a builder query's short code and the finding's text |
| `ListHistory` | `history.list`: a page of runs, newest first |
| `HistoryEntry` | The server, when it records a run |

The server sets the author from the request. An input that names an author fails validation. `AddNote` also refuses the `finding` category, because saving a finding is the only way to make a finding note.

A body needs some text other than spaces and is at most 32,000 characters. The schema counts characters the way Postgres counts them, so an emoji counts once.

Nights and times arrive as `Temporal` values, because tRPC's transformer rebuilds them on the server. The database checks a note's dates against its precision and against each other, so the input schemas skip those checks.

A finding re-runs its query after a scoring change, so the query has to give its nights as dates. `findingNights(spec)` returns the spec's first and last night, and the finding's note shows them. For a relative range like `{last: 14}`, it fails with `relative_nights`. Saving a finding replaces such a range with dates ([Findings](#findings)).

## Service

`NotesService` in `packages/server/src/notes/notes-service.ts` reads and writes notes with Drizzle on the write pool. The web app's procedures and MCP's note tools both call it.

| Method | What it does |
|---|---|
| `add(input, author)` | Checks the note, stores it with the author, and returns it |
| `get(id)` | Returns the note, or `not_found` |
| `list({ from, to, category })` | Returns the notes whose nights overlap the range, ordered by first night, newest first |
| `update(patch, author)` | Changes the fields that the patch names, records the author as the editor, and returns the note |
| `remove(id)` | Sets `deleted_at` and returns the note |
| `restore(id)` | Clears `deleted_at` and returns the note |
| `link(id)` | Returns the URL that opens the note in the web app, `/notes/<id>` on the public URL |

`list` leaves out deleted notes. A note dated to the month or the year covers that whole period, so a note for March 2030 is in the list for 10 to 20 March 2030.

### Editing and deleting

`update` reads the note with a row lock, applies the patch to it, and checks the result. The lock makes a second edit of the same note wait for the first.

```mermaid
flowchart TD
  read[Read the note with a row lock] --> found{Found, and not deleted?}
  found -->|no| missing[not_found]
  found -->|yes| check[Apply the patch and run validateNote]
  check -->|fails| invalid[invalid, with a reason]
  check -->|passes| write[Write the fields, updated_at, and the editor]
```

A deleted note can't be edited until it's restored. `get` still returns it, with `deletedAt` set, so the web app can offer to undo a delete. A second `remove` leaves `deleted_at` at the first deletion time. `restore` on a note that isn't deleted returns it unchanged.

### Checks

`validateNote` checks a note before `add` or `update` writes it. A finding note is read-only except for its body, because its nights and category come from its finding. A note's time range must fall inside its nights. A night runs from noon to noon on the CPAP's clock, which stays on winter time all year ([Configuration](configuration.md#the-cpaps-clock)). The range can start at noon on the first night and end at noon on the day after the last night. `validateNote` finds when each night opens with `nightOpens(night, zone)` from `@airway/contract/clock`.

Three CHECK constraints on `notes.notes` check the dates. When an input fails `validateNote` or breaks one of those constraints, the service returns `invalid` with a reason and a message for the person:

| Reason | Message |
|---|---|
| `time_range_outside_nights` | The time range must fall inside the note's nights. |
| `finding_read_only` | A finding note is read-only except for its body. |
| `notes_dates_match_precision` | A note dated to the month starts on the 1st, and a note dated to the year starts on 1 January. |
| `notes_last_night_order` | The last night must be on or after the first night. |
| `notes_time_range` | A time range needs a start and a later end, and only a note dated to the day can have one. |

Any other failed statement returns `unavailable`.

### Logs and spans

Each method runs in a span named after it, such as `NotesService.add`. `get`, `update`, `remove`, and `restore` set the note's ID as an attribute, and `add` sets the ID after it writes the note. `add` and `update` also set the category, and `list` sets the number of notes.

Spans and logs leave out the note's body, which can hold medical details. When a statement fails, the service logs only the Postgres error's name, code, constraint, and message, because Drizzle's error message and Postgres's `detail` field both include the row's values.

## Findings

`FindingsService` in `packages/server/src/findings/findings-service.ts` saves a builder query as a finding, reads a finding, and runs its query again.

| Method | What it does |
|---|---|
| `save({ shortCode, body }, author, signal)` | Runs the query and stores a finding note, its finding, and its first snapshot |
| `get(id)` | Returns the note, the short code, and the snapshots, newest `derived_version` first |
| `runNow(id, channel, signal)` | Runs the finding's query and returns the result as a snapshot |

### Saving

```mermaid
flowchart TD
  code[Short code] --> resolve{links.resolve}
  resolve -->|no such code| missing[not_found]
  resolve -->|SQL statement| invalid[invalid]
  resolve -->|builder query| run[Run the query on the author's pool]
  run --> pin["Replace the range with the nights that the run read, and shorten that query"]
  pin --> write[One transaction: the note, the finding, the snapshot]
```

- **Builder queries only.** airway runs a finding's query again after a scoring change, so the query needs fixed nights. airway can't read the nights of a SQL statement, so `save` refuses a SQL short code and tells the caller to rebuild the query with `run_query`.
- **Fixed nights.** A `{last: n}` range covers different nights each day. `save` replaces it with the first and last night that the run read, and stores the finding under that query's short code. The note gets the same two dates. A one-night query stores `last_night` as null.
- **Version.** The run returns the `derived_version` of the tables that it read ([Query](query.md#running-a-query)), and the snapshot stores it.
- **Rows.** `toSnapshotResult` flattens the result with `toTable` and cuts the rows with `cutRows`, the function that cuts a tool's result, so a snapshot has at most 200 rows and 25,000 characters. A cut snapshot has `truncated: true`. A date or a time is ISO 8601 text, because `jsonb` has no date type.
- **Columns.** A snapshot stores each column's key, label, kind, and display unit, the same fields as a column of a builder result ([Query](query.md#running-a-query)). A page can then format a stored value the way the explorer formats a query's result, even after a later version of airway changes the column's kind or unit. The snapshot of a query with a step starts with a column whose key is `bucket`. For a step shorter than a night, the column's kind is `timestamp` and its label is `Time`. For a step of a night or longer, its kind is `date` and its label is the step's name, such as `Week`.
- **One transaction.** The note, the finding, and the snapshot are written together on the write pool. A SQL code, an unknown code, or a failed run saves nothing.

`writeSnapshot(db, noteId, snapshot)` inserts one snapshot row. `save` calls it inside its transaction.

### Reading and running again

`get` returns `not_found` for a note in another category. It still returns a deleted finding, with `deletedAt` set on its note. `save` writes a finding with its first snapshot, so `Finding.snapshots` always has at least one.

`runNow` runs the finding's query on the caller's pool and returns a snapshot with the current `derived_version` and time. It doesn't save the result, so a finding keeps the rows that its text describes.

Each method runs in a span named after it, such as `FindingsService.save`, and sets the note's ID as an attribute. `save` and `runNow` also set the row count, `truncated`, and `derived_version`.

## Web pages

The web app's notes pages live in `packages/web/src/notes/`. `/notes` shows the list of notes. Its child pages, `/notes/new` and `/notes/$id`, open beside the list. At 1024 px and up, the list is a 400 px column on the left. On `/notes` itself, when the list has a note, the right side shows "Choose a note from the list, or add one." Below 1024 px, CSS hides the hint, and hides the list while a child page is open. An open child page renders the page's only `<h1>`, so the list's "Notes" title is an `<h2>`.

### List

The route's loader fetches `notes.list`, which returns every note that isn't deleted, sorted by first night, newest first. `NotesPage` reads the result from the query cache and passes it to `NotesView`. Each row links to `/notes/$id` and shows the note's dates, its category, its author, and the first two lines of its text. The open note's row has `aria-current="page"` and a gray background. `authorLabel` from `@airway/contract/author` returns the name the page shows for a note's author, such as "Alex" or "Agent for Sam".

`formatNoteDate` formats a note's nights at the note's date precision:

| Note | Shown as |
|---|---|
| Day | Nov 12, 2026 |
| Day range in one month | Sep 14 – 20, 2026 |
| Day range across months | Sep 28 – Oct 3, 2026 |
| Month, month range | Oct 2026, Oct – Nov 2026 |
| Year, year range | 2025, 2025 – 2026 |

Before anyone adds a note, the list shows "No notes yet" in place of the filter and rows.

### Category filter

The filter above the rows has All and the seven categories. Picking a category sets `?category=` on the current page and leaves the page's other search params unchanged. An open note stays open, and a [prefilled](#prefill) new note form still shows its night and time range. The route's loader then fetches `notes.list` for that category, and the server filters the list. Child pages keep the param, so the filter stays set while a note is open. If `category` is unknown, the list shows every note. If no notes match the category, the list shows "No <category> notes." under the filter.

### Note page

`/notes/$id` shows one note. The route reads the ID from the path. It shows the not-found panel when the ID isn't a positive integer or when `notes.get` returns `NOT_FOUND`. `NoteView` shows:

- the note's dates from `formatNoteDate`, with its category beside them
- the time range in home time, such as "3:13:30 AM – 3:14:10 AM EST", when the note has one
- the author and the day the note was added, such as "Alex · added Nov 12, 2026"
- after an edit, the editor and the day of the edit, such as "edited by Sam Nov 13, 2026"
- for a deleted note, "This note was deleted on Nov 20, 2026."
- the note's text, through `NoteBody`

All days are in the home time zone.

Below 1024 px, a "← Notes" link above the dates returns to the list with the same filter.

A note has an Edit link and a Delete button. Delete opens a dialog that asks "Delete this note?" and says "The note from Nov 12, 2026 disappears from airway and from agents." The dialog's Delete note button calls `notes.delete`, opens the list, and shows the toast "Note deleted" with an Undo button. The toast closes after 8 seconds or when the person closes it. Undo calls `notes.restore` and opens the note again. A deleted note has a Restore button in place of Edit and Delete. Restore also calls `notes.restore`. When a delete or restore fails, an error toast shows the server's message.

### Finding page

A finding opens on `/notes/$id` like any note. When the note's category is `finding`, the route's loader also calls `findings.get`, and `NotePage` renders `FindingPage`, which passes the finding to `FindingView`.

```mermaid
sequenceDiagram
  participant R as /notes/$id loader
  participant A as API
  R->>A: notes.get
  A-->>R: the note
  opt the note's category is finding
    R->>A: findings.get
    A-->>R: the short code and the snapshots
  end
```

`FindingView` renders the note through `NoteView`, so a finding has the same heading, author line, text, Edit link, Delete button, and Restore button. The heading shows the finding's nights, because `save` sets the note's dates to the nights of the query. Editing a finding changes only its text ([Edit form](#edit-form)). `FindingView` adds three parts, and renders them for a deleted finding too:

- **Open in explorer** links to `/s/<code>`, the [short link](explorer.md#opening-a-short-link) of the finding's query. The query has fixed nights, so the explorer runs it over the same nights each time.
- **Copy link** copies the page's address, such as `https://airway.example/notes/7`, and shows "Link copied" beside the button.
- [`SnapshotResults`](#snapshot) renders **the newest snapshot** under the buttons. `FindingPage` compares the snapshot's `derived_version` with the one in `app.status`, which every route has in its context. When the two differ, `SnapshotResults` shows the "Outdated." banner.

### Snapshot

`SnapshotResults` renders one [snapshot](#saving) of a finding in a [`ResultsSection`](explorer.md#results-area), the component that also lays out the explorer's results:

1. A header line that says when the snapshot's query ran and how many rows the snapshot has, such as "Ran Dec 2 at 9:14 AM EST · 4 rows".
2. An "Outdated." banner for an outdated snapshot. It says that airway's calculations have changed since the finding was saved, and that the explorer shows the query's current result.
3. Line charts, when `snapshotTable` returns a chart. The charts [mark](charts.md#markers) the settings changes and the other notes in the finding's nights. A legend above the charts labels the two shapes.
4. A "Truncated." banner when the snapshot stores only the first rows of the query's result. It says how many rows the table shows.
5. The table, in `ResultTable`, with each value in the unit that the snapshot stores for its column.

`FindingPage` loads the settings changes and notes in the finding's nights with `summary.settingsChanges` and `notes.list`, and `trendMarkers` converts them to markers, as in the [explorer](explorer.md#results-area). `FindingPage` leaves out the finding's own note, which the page already shows. The snapshot renders without waiting for the markers. When either request fails, a line under the snapshot says the markers couldn't load.

`isOutdated(snapshot, currentVersion)` returns true when the snapshot's `derived_version` differs from the current version of the derived tables. The page leaves the snapshot's `derived_version` number out and shows the banner, because a reader needs to know only whether the result is still current.

`snapshotTable(result)` converts the stored table to the table and the charts that the page draws. It parses each cell of a `date` or `timestamp` column from its ISO 8601 text into a Temporal value, and it decides what to chart:

```mermaid
flowchart TD
  s[Snapshot] --> x{"Does the bucket column or a breakdown contain dates or times?"}
  x -->|yes| r{"One row per date or time?"}
  r -->|yes| lines["A line chart per calculation, then the table"]
  r -->|no| table[The table only]
  x -->|no| n{"At least two rows?"}
  n -->|yes| bars["The table, with a bar in each calculation's cells"]
  n -->|no| table
```

- **Lines.** [`tableChart`](explorer.md#sql-results) charts each number calculation over the bucket column, or over the first breakdown that contains dates or times. A calculation that returns a time, such as `MIN(ts)`, is never the x axis. A breakdown of numbers, such as a session number, is never a line. The server takes the bucket column's label from `BUCKET_LABELS` in `@airway/contract/api/summary`, which maps the night, week, and month steps to "Night", "Week", and "Month". `snapshotTable` reads the label back and sets the date axis's `step`, so a week or month chart marks each settings change and note on the bucket that contains it.
- **Table only.** A snapshot with a step and a breakdown has several rows per bucket. A line through them would join values of different groups, so the page shows only the table.
- **Bars.** A snapshot without a date or time to chart over is a list of groups. `snapshotTable` sets `barMax` on each number calculation to the column's largest value, and [`ResultTable`](explorer.md#results-area) draws a bar in each of the column's cells. `snapshotTable` leaves `barMax` unset on a column with a negative value, because a bar's length can't show a value below zero. It also leaves `barMax` unset on a column whose values are all 0 or null.

### Add form

`/notes/new` renders `NewNotePage`, which wraps `NoteForm`. The form has these fields:

- First night
- Last night (optional)
- Date precision: Day, Month, or Year
- Category: the six categories other than `finding`
- From and To (optional)
- Body, in Markdown

Save runs `toNoteInput`, which builds the `notes.add` input and checks it with the contract's `AddNote` in the browser. `toNoteInput` also runs three checks that `AddNote` leaves to the server:

- The last night can't be before the first night.
- From and To must both be set or both be empty.
- To must be after From and no later than the end of the last night.

Each invalid field shows its message under it, and focus moves to the first invalid field.

While the save runs, Save shows a spinner and ignores presses. Each submit clears the server message from the previous save. When the server rejects a save with `BAD_REQUEST`, the form shows the server's message above the buttons. For any other error, the form shows "Couldn't save the note. Try again." After a save, the page opens the new note. Cancel returns to the list.

For a note dated to the month or year, the form still shows both date pickers. The form sends the 1st of the picked month, or 1 January of the picked year, for both nights. The line under First night reads "Dated to November 2026" or "Dated to 2026". Only a note dated to the day can have a time range, so the form hides the time fields and clears their values.

#### Time range

From and To are clock times in the home time zone. `toInstantRange` places From during the first night, and To during the last night, or during the first night when the note has one night. `toInstantRange` places each time on its night's date when the resulting instant is at or after the night opens (`nightOpens`), and on the next day otherwise. A night opens at noon on the CPAP's clock, so it opens at 12:00 home time in winter and at 13:00 during daylight saving time. On a note for Sep 14 to 20, From 22:00 and To 07:00 resolve to Sep 14 at 22:00 and Sep 21 at 07:00.

When To is before From, `toInstantRange` moves To a day later, which always puts it after From. On a one-night note in winter, a range from 22:00 to 12:00 then ends at the night's close, which is when the next night opens. When To, moved or not, is after the last night's close, `toInstantRange` returns `to_after_close`, and the form shows when the night ends, such as "The night ends at 12:00 on Thu Jan 15." `toInstantRange` returns `to_after_close` for these one-night ranges:

- 22:00 to 12:30 in winter.
- 23:00 to 22:00, because To moves to 22:00 the next day.
- A range that ends after 12:00 on the night of the autumn clock change, because the next night opens at 12:00 home time instead of 13:00.

When To and From resolve to the same instant, `toInstantRange` returns `to_before_from`, and the form shows "To must be after From." The server also checks that the range falls inside the note's nights.

When From or To has a time, the line under the field shows the day and time it resolves to, such as "Mon, Sep 14, 10:00:00 PM EDT".

For a time in the repeated hour of the autumn clock change, `toInstantRange` uses the first occurrence. The zone abbreviation on the line under the field, such as EDT, tells the two occurrences apart. A time in the skipped hour of the spring change doesn't exist, so the form rejects it and shows a message such as "2:30 AM doesn't exist on Sun, Mar 8. The clocks go from 2:00 AM to 3:00 AM." `toInstantRange` reads both clock times in the message from the time zone's transition.

#### Prefill

A link to `/notes/new` can set three search params: `night`, `from`, and `to`. `night` is a date, and `from` and `to` are instants, written as in the [waveform viewer's path](waveforms.md#links). `notePrefill` builds the form's starting values from the three params:

| Address | Form |
|---|---|
| None of the three params | Empty |
| A night and a time range inside that night | First night is set to the night, and From and To are set to the range's clock times in the home zone. The line under the title reads "The waveform viewer filled in the night and the time range." |
| Anything else | Empty, and the line under the title reads "This link's night or time range isn't valid, so the form starts empty." |

The third row covers a missing param, a param that doesn't parse, a range that ends at or before its start, and a range outside the night. A range is inside the night when it starts at or after the instant that the night opens and ends at or before the instant that the next night opens. The server runs the same check.

The form sends the link's two instants until the person changes the nights, the date precision, From, or To. So for a range in the repeated hour of the autumn clock change, the form sends the link's instants, although From and To alone would resolve to the first occurrence.

After a save, the link to the new note drops `night`, `from`, and `to`, because the router's [`search.strict` option](web.md#routes) is on.

### Edit form

`/notes/$id/edit` shows the same form as `/notes/new`, filled in from the note, with its time range as home-zone clock times. Save calls `notes.update` with the note's ID and only the fields that differ from the loaded note, because `UpdateNote` is a partial patch. When no field differs, Save returns to the note without a call. For a deleted note, `/notes/$id/edit` shows the not-found panel. If the note is deleted after the form opens, the server rejects the save with `NOT_FOUND`. The form then shows "This note was deleted. Restore it to edit it." and links to the note page, which has the Restore button.

Until the person edits the nights, date precision, From, or To, the form shows the note's stored time range, and Save leaves the range out of the patch. Rebuilding the range from From and To would overwrite a range that an agent stored, such as one that starts after the first night.

A finding note's nights and category come from its finding. The edit form disables every field but Body, shows a hint that says why, and sends only the body.

### Markdown

`NoteBody` renders a note's text as Markdown with [react-markdown](https://github.com/remarkjs/react-markdown). The [remark-gfm](https://github.com/remarkjs/remark-gfm) plugin adds GitHub Flavored Markdown tables, strikethrough, and task lists, and turns bare URLs into links. A table has the same rules as the app's other tables. Lines of text are at most 680 px wide, but a table and a finding's snapshot can use the whole width of the note pane. A table wider than the pane scrolls sideways inside the note.

`NoteBody` drops raw HTML, and react-markdown's default `urlTransform` removes unsafe link targets, such as `javascript:` URLs. `NoteBody` adds `rel="noreferrer"` to links. The Content-Security-Policy allows images only from airway itself, so a remote image would render as a broken icon. `NoteBody` renders every image as its alt text instead.

In a list row, `NoteBody` parses only the first 300 characters of the text, which is enough to fill two lines. It renders only the text, with the Markdown formatting removed, and CSS cuts it off after two lines.

## Migrations

`drizzle-kit generate` writes the SQL migrations from the schema into `packages/contract/drizzle/`. After changing `notes/schema.ts`, run it and commit the new migration with the change:

```sh
pnpm --filter @airway/contract migrations:generate --name <what-changed>
```

CI runs the same script in the step "Check the notes migrations are up to date". If the script creates a migration in CI, a schema change was committed without its migration, and the step fails.

A migration that changes stored notes is a breaking change, so mark its PR title with `!`.

The server's build copies the migrations to `dist/migrations/`. At startup, `migrateNotes` in `db/migrate.ts` applies them on the write pool while it holds airway's advisory lock. Polls and rebuilds take the same lock, so they can't run during a migration. It waits up to 5 minutes for the lock. Drizzle records each applied migration's hash in `drizzle.__drizzle_migrations`.

Before it applies any migration, `migrateNotes` compares the recorded hashes with the hashes of the image's migrations. If a recorded hash is missing from the image's migrations, a newer image migrated the database, and this image is a rollback. The older image's queries may not match the newer schema, so `migrateNotes` fails with `unknown_migration` before it applies any migration. To recover, deploy the newer image again or restore the `notes` schema from a backup.
