import { describe, expect, it } from "vitest";
import { checkMigrations, getMigrationReasons } from "../../src/db/migrate.ts";

describe("checkMigrations", () => {
  it.each([
    { name: "nothing is applied", applied: [], known: ["a", "b"], expected: { kind: "ok" } },
    {
      name: "every applied hash is known",
      applied: ["a"],
      known: ["a", "b"],
      expected: { kind: "ok" },
    },
    {
      name: "one applied hash is unknown",
      applied: ["a", "c"],
      known: ["a", "b"],
      expected: { kind: "unknown", hashes: ["c"] },
    },
  ])("returns $expected.kind when $name", ({ applied, known, expected }) => {
    expect(checkMigrations(applied, known)).toEqual(expected);
  });
});

describe("getMigrationReasons", () => {
  it.each([
    { name: "a run succeeded", kind: "done", expected: [] },
    { name: "a run is in flight", kind: "migrating", expected: [{ kind: "notes_migrating" }] },
    { name: "a migration failed", kind: "failed", expected: [{ kind: "migration_failed" }] },
    {
      name: "the database has a migration from a newer image",
      kind: "unknown",
      expected: [{ kind: "unknown_migration" }],
    },
  ] as const)("returns the reasons when $name", ({ kind, expected }) => {
    expect(getMigrationReasons({ kind })).toEqual(expected);
  });
});
