# Notes

This page describes what notes and findings store and how they're added and edited.

A note is text about one or more nights. It might record a procedure, a sleep study, or a new mask. A finding is a note that also stores the query it came from and that query's results, so you can check the conclusion again after the scoring rules change.

## Tables

Notes live in the `notes` Postgres schema. A rebuild replaces the `derived` schema and never touches `notes`, because airway can't recompute what people and agents write. The server's `notes/schema.ts` defines the tables with Drizzle.

```mermaid
erDiagram
  notes ||--o| findings : "a finding note has"
  short_links ||--o{ findings : "queried by"
  findings ||--o{ finding_snapshots : "one per derived_version"
  short_links ||--o{ query_history : "run as"
```

`save_finding` stores a finding's first snapshot. The table holds one per `derived_version`, so that the results of two versions can be compared. The query itself is stored in a short link, which the finding and the query history both reference.

Deleting a note only marks it as deleted. Its rows stay in the database, so the delete can be undone. airway never deletes query history.

An author is an email, a name, and a channel, which is `web` or `mcp`. airway copies the email and name when it writes the row, so a note shows the name that its author had at that time. An edit overwrites the note and records who made the edit and when, so airway stores only the latest version.

Text columns with a fixed set of values use CHECK constraints rather than Postgres enums, so adding a value is a one-line migration.

Spans and logs leave out a note's body, because it can hold medical details.

## Checks

Several layers check a note before airway stores it. An edit goes through the same layers.

```mermaid
flowchart TD
  form["web form"] -- "notes.add" --> schema
  tool["add_note tool"] --> schema
  schema["input schema: each field on its own"] --> validate
  validate["validateNote: the time range, and what a finding allows"] --> constraints
  constraints["CHECK constraints: the dates"] --> stored[(notes)]
  form -- "invalid field" --> field["a message under the field"]
  schema -- rejects --> rejected["the request fails"]
  validate & constraints -- rejects --> invalid["invalid, with a message for the person"]
```

The input schemas in `@airway/contract/notes/inputs` serve the web form, the API, and the tool. The web form also checks the dates and the time range, so most mistakes show under their field before the form sends anything.

A note's time range must fall inside its nights. A night runs from noon to noon on the CPAP's clock, which stays on winter time all year ([Configuration](configuration.md#the-cpaps-clock)).

A finding's nights and category come from its query, so an edit can change only its text.

## Two edits of one note

Two people can open the same note and both save it. The second save fails with `CONFLICT`, so the second person sees the first person's changes before overwriting any of them.

```mermaid
sequenceDiagram
  participant Sam
  participant airway
  participant Alex
  Sam->>airway: open the note
  Alex->>airway: open the note
  Sam->>airway: save with loadedUpdatedAt
  airway-->>Sam: saved, with a new updatedAt
  Alex->>airway: save with loadedUpdatedAt
  airway-->>Alex: CONFLICT
  Alex->>airway: fetch the note
  Note over Alex: the form shows Sam's changes
  Alex->>airway: save again with Sam's updatedAt
  airway-->>Alex: saved
```

`notes.update` requires `loadedUpdatedAt`, the note's `updatedAt` at the time the form loaded the note. airway locks the row, and then compares `loadedUpdatedAt` with the stored `updatedAt`. `updatedAt` works as the note's version because only an edit changes it, and Postgres stores it to the microsecond. A separate version column would need a migration.

Deleting and restoring a note skip the check, because neither one changes the note's content. Neither one changes `updatedAt` either, so a person can still save an edit after someone else deletes and restores the note.

After the conflict, the form keeps what Alex typed and lists the fields that Sam changed. When Alex saves again, the form sends only the fields that Alex changed, so Sam's changes to the remaining fields aren't overwritten. Cancel discards Alex's edit.

## Findings

An agent saves a finding with [`save_finding`](mcp.md#tools), and the web app shows it as a note with its results.

```mermaid
flowchart TD
  code[short link] --> resolve{"what does it store?"}
  resolve -->|nothing| missing[not_found]
  resolve -->|SQL statement| invalid[invalid]
  resolve -->|builder query| run[run the query]
  run --> pin["store the query again with the nights that it read"]
  pin --> write["one transaction: the note, the finding, the snapshot"]
```

- **Only builder queries.** A person has to be able to run a finding's query again over the same nights. airway can't tell which nights a SQL statement reads, so `save_finding` rejects SQL statements and tells the agent to rebuild the query with `run_query`.
- **Fixed nights.** The last n nights are different nights each day. airway replaces that range with the first and last night that the run read, and the note gets the same dates.
- **Snapshot.** A snapshot has the same row and character limits as an [agent's result](mcp.md#caps). It stores each column's label, kind, and unit with the rows, so the page can still format the values after a later version of airway changes the column.

The finding page links to the query in the explorer, which runs it again. airway doesn't save that result, so the finding keeps the rows that its text describes.

When `derived_version` has changed since airway stored the snapshot, the page shows an "Outdated." banner. The banner leaves out the version numbers, because a reader needs to know only whether the result is still current.

## Migrations

`drizzle-kit generate` reads the schema and writes SQL migrations to `packages/server/drizzle/`. After you change `notes/schema.ts`, run this command and commit the new migration with the change:

```sh
pnpm --filter @airway/server migrations:generate --name <what-changed>
```

CI runs the same script in the step "Check the notes migrations are up to date". If the script creates a migration in CI, a schema change was committed without its migration, and the step fails.

A migration that changes stored notes is a breaking change, so mark its PR title with `!`.

The server's build copies the migrations to `dist/migrations/`. At startup, `NotesMigrator` applies them on the write pool while it holds airway's advisory lock. Polls and rebuilds take the same lock, so they can't run during a migration. The migrator waits up to 5 minutes for the lock. Drizzle records each applied migration's hash in `drizzle.__drizzle_migrations`.

Before it applies any migration, the migrator compares the recorded hashes with the hashes of the image's migrations. If a recorded hash is missing from the image's migrations, a newer image migrated the database, and this image is a rollback. The older image's queries may not match the newer schema, so the migrator fails with `unknown_migration`. To recover, deploy the newer image again or restore the `notes` schema from a backup.
