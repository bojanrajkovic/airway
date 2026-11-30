import { describe, expect, it } from "vitest";
import { readinessReasons, type ReadinessInputs } from "../../src/runtime/startup.ts";

const READY: ReadinessInputs = {
  database: true,
  nightPoolReady: true,
  migrations: { kind: "done" },
  ingest: { queryable: true, status: { kind: "ready" } },
};

describe("readinessReasons", () => {
  it.each<{ name: string; inputs: Partial<ReadinessInputs>; expected: unknown[] }>([
    { name: "every check passes", inputs: {}, expected: [] },
    {
      name: "the database is unreachable",
      inputs: { database: false },
      expected: [{ kind: "database_unreachable" }],
    },
    {
      name: "the night pool hasn't warmed up",
      inputs: { nightPoolReady: false },
      expected: [{ kind: "night_pool_not_ready" }],
    },
    {
      name: "the migrations and a rebuild are running",
      inputs: {
        migrations: { kind: "migrating" },
        ingest: { queryable: false, status: { kind: "rebuilding" } },
      },
      expected: [{ kind: "notes_migrating" }, { kind: "derived_rebuilding" }],
    },
    {
      name: "a migration failed",
      inputs: { migrations: { kind: "failed" } },
      expected: [{ kind: "migration_failed" }],
    },
    {
      name: "the database has a migration from a newer image",
      inputs: { migrations: { kind: "unknown" } },
      expected: [{ kind: "unknown_migration" }],
    },
    {
      name: "a rebuild is running and derived can't be queried",
      inputs: { ingest: { queryable: false, status: { kind: "rebuilding" } } },
      expected: [{ kind: "derived_rebuilding" }],
    },
    {
      name: "the startup loop is blocked",
      inputs: {
        ingest: { queryable: false, status: { kind: "blocked", reason: "nights_dropped" } },
      },
      expected: [{ kind: "derived_blocked", reason: "nights_dropped" }],
    },
    {
      name: "the startup loop is blocked while queries read the old tables",
      inputs: {
        ingest: { queryable: true, status: { kind: "blocked", reason: "nights_dropped" } },
      },
      expected: [],
    },
  ])("returns the unmet checks when $name", ({ inputs, expected }) => {
    expect(readinessReasons({ ...READY, ...inputs })).toEqual(expected);
  });
});
