import { DERIVED_VERSION } from "@airway/derived/ddl";
import { describe, expect, test } from "vitest";
import type { ImportSummary } from "../../../src/ingest/services/import.ts";
import { checkMeta, toPollOutcome } from "../../../src/ingest/services/poller.ts";

const summary = (failed: string[]): ImportSummary => ({
  planned: 2,
  committed: 2 - failed.length,
  failed: failed.map((night) => Temporal.PlainDate.from(night)),
  nightsBeforeStr: 0,
});

describe("toPollOutcome", () => {
  test("returns ok when every planned night committed", () => {
    const clean = summary([]);

    expect(toPollOutcome(clean)).toEqual({ kind: "ok", summary: clean });
  });

  test("returns failed when a night failed", () => {
    const partial = summary(["2030-03-01"]);

    expect(toPollOutcome(partial)).toEqual({ kind: "failed", summary: partial });
  });

  test("returns waiting when STR.edf isn't ready", () => {
    const waiting = { ...summary([]), planned: 0, committed: 0, nightsBeforeStr: null };

    expect(toPollOutcome(waiting)).toEqual({ kind: "waiting" });
  });

  test("returns skipped when another session holds the lock", () => {
    expect(toPollOutcome({ kind: "lock_unavailable" })).toEqual({ kind: "skipped" });
  });

  test.each([
    { kind: "version_mismatch", stored: DERIVED_VERSION + 1 },
    { kind: "derived_empty" },
  ] as const)("returns $kind unchanged", (unusable) => {
    expect(toPollOutcome(unusable)).toEqual(unusable);
  });
});

describe("checkMeta", () => {
  test.each([
    {
      meta: { kind: "present", version: DERIVED_VERSION, schemaHash: "hash" },
      expected: null,
    },
    {
      meta: { kind: "present", version: DERIVED_VERSION + 1, schemaHash: "hash" },
      expected: { kind: "version_mismatch", stored: DERIVED_VERSION + 1 },
    },
    {
      meta: { kind: "present", version: DERIVED_VERSION - 1, schemaHash: "hash" },
      expected: { kind: "version_mismatch", stored: DERIVED_VERSION - 1 },
    },
    { meta: { kind: "empty" }, expected: { kind: "derived_empty" } },
    { meta: { kind: "missing" }, expected: { kind: "derived_empty" } },
  ] as const)("returns $expected for $meta", ({ meta, expected }) => {
    expect(checkMeta(meta)).toEqual(expected);
  });
});
