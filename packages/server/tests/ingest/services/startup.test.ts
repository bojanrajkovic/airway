import { describe, expect, test } from "vitest";
import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import type { StoredMeta } from "../../../src/ingest/tables/meta.ts";
import { LOCK_RETRY_INTERVAL, POLL_INTERVAL } from "../../../src/ingest/services/poller.ts";
import {
  afterPoll,
  decideStartupRebuild,
  type StartupDecision,
} from "../../../src/ingest/services/startup.ts";

const HASH = "image-hash";

const present = (version: number, schemaHash: string): StoredMeta => ({
  kind: "present",
  version,
  schemaHash,
});

describe("decideStartupRebuild", () => {
  test.each<{ name: string; meta: StoredMeta; expected: StartupDecision }>([
    {
      name: "rebuilds a missing derived and blocks queries until the swap",
      meta: { kind: "missing" },
      expected: { kind: "rebuild", reason: "missing", serveOld: false },
    },
    {
      name: "rebuilds an empty derived and blocks queries until the swap",
      meta: { kind: "empty" },
      expected: { kind: "rebuild", reason: "empty", serveOld: false },
    },
    {
      name: "keeps a derived at the image's version",
      meta: present(DERIVED_VERSION, HASH),
      expected: { kind: "none" },
    },
    {
      name: "keeps a derived at the image's version even when its hash differs",
      meta: present(DERIVED_VERSION, "other-hash"),
      expected: { kind: "none" },
    },
    {
      name: "rebuilds an older version with the same schema and serves the old tables during the rebuild",
      meta: present(DERIVED_VERSION - 1, HASH),
      expected: { kind: "rebuild", reason: "version_differs", serveOld: true },
    },
    {
      name: "rebuilds a newer version with the same schema and serves the old tables during the rebuild",
      meta: present(DERIVED_VERSION + 1, HASH),
      expected: { kind: "rebuild", reason: "version_differs", serveOld: true },
    },
    {
      name: "rebuilds an older version with another schema and blocks queries until the swap",
      meta: present(DERIVED_VERSION - 1, "other-hash"),
      expected: { kind: "rebuild", reason: "version_differs", serveOld: false },
    },
    {
      name: "rebuilds a newer version with another schema and blocks queries until the swap",
      meta: present(DERIVED_VERSION + 1, "other-hash"),
      expected: { kind: "rebuild", reason: "version_differs", serveOld: false },
    },
  ])("$name", ({ meta, expected }) => {
    expect(decideStartupRebuild(meta, HASH)).toEqual(expected);
  });
});

describe("afterPoll", () => {
  const now = Temporal.Duration.from({ seconds: 0 });

  test.each([
    { kind: "derived_empty", phase: "starting", wait: now },
    { kind: "skipped", phase: "polling", wait: LOCK_RETRY_INTERVAL },
    { kind: "ok", phase: "polling", wait: POLL_INTERVAL },
    { kind: "failed", phase: "polling", wait: POLL_INTERVAL },
    { kind: "waiting", phase: "polling", wait: POLL_INTERVAL },
    { kind: "version_mismatch", phase: "polling", wait: POLL_INTERVAL },
  ] as const)("after a $kind poll, moves to $phase", ({ kind, phase, wait }) => {
    const next = afterPoll(kind);

    expect(next.phase).toBe(phase);
    expect(Temporal.Duration.compare(next.wait, wait)).toBe(0);
  });
});
