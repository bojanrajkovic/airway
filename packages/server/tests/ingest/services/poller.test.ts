import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { errAsync, okAsync } from "neverthrow";
import { describe, expect, test } from "vitest";
import type { ImportSummary } from "../../../src/ingest/services/import.ts";
import { checkMeta, pollOutcome } from "../../../src/ingest/services/poller.ts";

const summary = (failed: string[]): ImportSummary => ({
  planned: 2,
  committed: 2 - failed.length,
  failed: failed.map((night) => Temporal.PlainDate.from(night)),
  nightsBeforeStr: 0,
});

describe("pollOutcome", () => {
  test("returns ok when every planned night committed", async () => {
    const clean = summary([]);

    expect((await pollOutcome(okAsync(clean)))._unsafeUnwrap()).toEqual({
      kind: "ok",
      summary: clean,
    });
  });

  test("returns failed when a night failed", async () => {
    const partial = summary(["2030-03-01"]);

    expect((await pollOutcome(okAsync(partial)))._unsafeUnwrap()).toEqual({
      kind: "failed",
      summary: partial,
    });
  });

  test("returns waiting when STR.edf isn't ready", async () => {
    const waiting = { ...summary([]), planned: 0, committed: 0, nightsBeforeStr: null };

    expect((await pollOutcome(okAsync(waiting)))._unsafeUnwrap()).toEqual({ kind: "waiting" });
  });

  test("returns skipped when another session holds the lock", async () => {
    expect((await pollOutcome(errAsync({ kind: "lock_unavailable" })))._unsafeUnwrap()).toEqual({
      kind: "skipped",
    });
  });

  test("returns a version_mismatch error as the outcome", async () => {
    const mismatch = { kind: "version_mismatch", stored: DERIVED_VERSION + 1 } as const;

    expect((await pollOutcome(errAsync(mismatch)))._unsafeUnwrap()).toEqual(mismatch);
  });

  test("returns a derived_empty error as the outcome", async () => {
    expect((await pollOutcome(errAsync({ kind: "derived_empty" })))._unsafeUnwrap()).toEqual({
      kind: "derived_empty",
    });
  });

  test("passes any other error through", async () => {
    const error = { kind: "query_failed", cause: new Error("connection reset") } as const;

    expect((await pollOutcome(errAsync(error)))._unsafeUnwrapErr()).toBe(error);
  });
});

describe("checkMeta", () => {
  test.each([
    {
      meta: { kind: "present", version: DERIVED_VERSION, schemaHash: "hash" },
      expected: undefined,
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
    expect(
      checkMeta(meta).match(
        () => undefined,
        (error) => error,
      ),
    ).toEqual(expected);
  });
});
