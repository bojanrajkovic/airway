import { describe, expect, it } from "vitest";
import { checkMigrations } from "../../src/db/migrate.ts";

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
