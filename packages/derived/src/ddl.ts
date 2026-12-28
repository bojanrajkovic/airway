import {
  Adjustment,
  AhiOutcome,
  EventSource,
  EventType,
  FileChecksum,
  FileKind,
  PercentileSignal,
  Period,
  SessionSource,
} from "@airway/contract/derived/values";
import { valuesOf } from "@airway/contract/enum";
import { RuleSet } from "@airway/contract/profile";
import type { Dataset } from "@airway/contract/registry/define";
import { nights } from "@airway/contract/registry/nights";
import { samples } from "@airway/contract/registry/samples";

/**
 * Goes up when a derived table's shape or a scoring rule changes. Tables built under another
 * version are out of date. docs/scoring.md records what each version changed.
 */
export const DERIVED_VERSION = 3;

/** Queries read the `derived` schema. A replacement is built in `derived_next`. */
export type DerivedSchema = "derived" | "derived_next";

// Returns the names of the dataset's columns that ingest reads from EDF files.
const listSignals = ({ columns }: Dataset): string[] =>
  columns
    .filter((column) => column.role === "metric" && column.recorded !== null)
    .map(({ name }) => name);

const oneOf = (column: string, values: readonly string[]): string =>
  `check (${column} in (${values.map((value) => `'${value}'`).join(", ")}))`;
const buildDoubleColumns = (names: readonly string[]): string =>
  names.map((name) => `${name} double precision`).join(",\n  ");

/**
 * Returns the statements that create `schema` and every derived table in it. `buildDerivedIndexes`
 * returns the statements for the indexes, and `buildDerivedKeys` returns the statements for the
 * foreign keys.
 *
 * The tables are logged, so Postgres keeps their rows after a switchover, failover, or crash and
 * replicates them to standbys. Deleting a nights row removes that night from every table that holds
 * a night's rows.
 */
export function buildDerivedTables(schema: DerivedSchema): string {
  return `
create schema ${schema};

create table ${schema}.meta (
  singleton boolean primary key default true check (singleton),
  derived_version integer not null,
  -- Stores the SHA-256 of the DDL that built the tables. The server compares it to decide whether
  -- its queries can read tables that another derived_version built.
  schema_hash text not null,
  built_at timestamptz not null
);

create table ${schema}.device (
  serial text primary key,
  model text not null
);

-- Has a row for every day that STR.edf covers, starting at the first imported night, whether or
-- not the machine was used that day.
create table ${schema}.daily_usage (
  day date primary key,
  usage double precision not null
);

create table ${schema}.settings_changes (
  night date not null,
  setting text not null,
  old_value double precision,
  new_value double precision,
  primary key (night, setting)
);

create table ${schema}.period_percentiles (
  period text not null ${oneOf("period", valuesOf(Period))},
  period_start date not null,
  signal text not null ${oneOf("signal", valuesOf(PercentileSignal))},
  p50 double precision,
  p95 double precision,
  primary key (period, period_start, signal)
);

create table ${schema}.nights (
  night date primary key,
  -- The machine's own numbers, null when STR.edf has no usage for the night.
  ${buildDoubleColumns(listSignals(nights))},
  -- The numbers that airway computes. On a night with only the machine's daily summary, the columns
  -- that come from detail files are null.
  sessions integer,
  expected_sessions integer not null,
  session_count_approximate boolean not null,
  longest_stretch double precision,
  obstructive_apneas integer,
  central_apneas integer,
  unclassified_apneas integer,
  hypopneas integer,
  arousals integer,
  events_outside_mask_on integer,
  adjusted_ahi double precision,
  adjusted_usage double precision,
  ahi_check text ${oneOf("ahi_check", valuesOf(AhiOutcome))},
  rule_set text not null ${oneOf("rule_set", valuesOf(RuleSet))},
  possibly_corrupted boolean,
  arrived_at timestamptz,
  has_details boolean not null generated always as (arrived_at is not null) stored
);

-- night is null for STR.edf and Identification.tgt.
create table ${schema}.files (
  path text primary key,
  kind text not null ${oneOf("kind", valuesOf(FileKind))},
  night date references ${schema}.nights on delete cascade,
  -- The segment that a BRP or PLD file's data belongs to. docs/data-model.md lists when it's null.
  segment smallint,
  size bigint not null,
  sha256 text not null,
  ctime timestamptz not null,
  checksum text not null ${oneOf("checksum", valuesOf(FileChecksum))},
  -- Is null when ingest doesn't check the file's records.
  bad_records integer
);

create table ${schema}.sessions (
  night date not null references ${schema}.nights on delete cascade,
  session smallint not null,
  ts timestamptz not null,
  ended_at timestamptz not null,
  source text not null ${oneOf("source", valuesOf(SessionSource))},
  primary key (night, session)
);

create table ${schema}.segments (
  night date not null references ${schema}.nights on delete cascade,
  segment smallint not null,
  session smallint not null,
  ts timestamptz not null,
  ended_at timestamptz not null,
  primary key (night, segment),
  -- Lets samples and breaths reference a segment together with its session.
  unique (night, segment, session),
  foreign key (night, session) references ${schema}.sessions on delete cascade
);

-- session is null only on a night without sessions.
create table ${schema}.events (
  night date not null references ${schema}.nights on delete cascade,
  session smallint,
  ts timestamptz not null,
  duration double precision,
  type text not null ${oneOf("type", valuesOf(EventType))},
  label text,
  source text not null ${oneOf("source", valuesOf(EventSource))},
  outside_mask_on boolean not null,
  -- The adjustment that excluded the event from the night's adjusted AHI, or null when the event
  -- counts.
  excluded_by text ${oneOf("excluded_by", valuesOf(Adjustment))},
  foreign key (night, session) references ${schema}.sessions on delete cascade
);

create table ${schema}.disconnections (
  night date not null references ${schema}.nights on delete cascade,
  session smallint not null,
  ts timestamptz not null,
  ended_at timestamptz not null,
  foreign key (night, session) references ${schema}.sessions on delete cascade
);

create table ${schema}.adjustments (
  night date not null references ${schema}.nights on delete cascade,
  adjustment text not null ${oneOf("adjustment", valuesOf(Adjustment))},
  events integer not null,
  minutes double precision not null,
  primary key (night, adjustment)
);

create table ${schema}.samples (
  night date not null,
  segment smallint not null,
  session smallint not null,
  ts timestamptz not null,
  ${buildDoubleColumns(listSignals(samples))}
);

create table ${schema}.breaths (
  night date not null,
  segment smallint not null,
  session smallint not null,
  ts timestamptz not null,
  duration double precision not null,
  amplitude double precision not null,
  inspiratory_volume double precision not null
);
`;
}

/** Pairs one DDL statement with the table that it locks while it runs. */
export type TableStatement = {
  table: "events" | "disconnections" | "files" | "samples" | "breaths";
  sql: string;
};

/**
 * Lists the statements that add the foreign keys from `files`, `samples`, and `breaths` to their
 * segment, one per key. A rebuild adds them after it loads every row, because Postgres would
 * otherwise check each row's key as it's inserted.
 *
 * The `samples` and `breaths` keys are `not valid`, so Postgres skips the rows that are already
 * loaded and checks only the rows that are inserted later. Checking the loaded rows would take longer
 * than any other step that runs at the same time. Airway writes a night's segments, samples, and
 * breaths from one computed night, so every loaded row already has its segment.
 */
export function buildDerivedKeyStatements(schema: DerivedSchema): TableStatement[] {
  return [
    {
      table: "files",
      sql: `alter table ${schema}.files add foreign key (night, segment)\n  references ${schema}.segments (night, segment)`,
    },
    ...(["samples", "breaths"] as const).map((table) => ({
      table,
      sql: `alter table ${schema}.${table} add foreign key (night, segment, session)\n  references ${schema}.segments (night, segment, session) on delete cascade not valid`,
    })),
  ];
}

const joinStatements = (statements: readonly TableStatement[]): string =>
  `\n${statements.map(({ sql }) => `${sql};`).join("\n")}\n`;

/** Joins the statements from `buildDerivedKeyStatements` into one string. */
export function buildDerivedKeys(schema: DerivedSchema): string {
  return joinStatements(buildDerivedKeyStatements(schema));
}

/**
 * Lists the statements that create the derived tables' indexes, one per index. A rebuild runs them
 * after it loads the nights. It builds the `samples` indexes before it fills the percentiles,
 * because the percentile statements scan `samples` by night.
 */
export function buildDerivedIndexStatements(schema: DerivedSchema): TableStatement[] {
  const percentiles = valuesOf(PercentileSignal).map(
    (signal) => `create index samples_night_${signal} on ${schema}.samples (night, ${signal})`,
  );

  return [
    { table: "events", sql: `create index events_night_ts on ${schema}.events (night, ts)` },
    {
      table: "disconnections",
      sql: `create index disconnections_night_ts on ${schema}.disconnections (night, ts)`,
    },
    { table: "samples", sql: `create index samples_night_ts on ${schema}.samples (night, ts)` },
    {
      table: "samples",
      sql: `-- "Latest samples" queries would otherwise scan the table.\ncreate index samples_ts on ${schema}.samples (ts)`,
    },
    ...percentiles.map((statement, i): TableStatement => ({
      table: "samples",
      sql:
        i === 0
          ? `-- Feeds percentile_cont sorted values, one night at a time.\n${statement}`
          : statement,
    })),
    { table: "breaths", sql: `create index breaths_night_ts on ${schema}.breaths (night, ts)` },
  ];
}

/** Joins the statements from `buildDerivedIndexStatements` into one string. */
export function buildDerivedIndexes(schema: DerivedSchema): string {
  return joinStatements(buildDerivedIndexStatements(schema));
}
