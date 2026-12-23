import { describe, expect, it } from "vitest";
import { ReadinessCheck } from "../../src/runtime/startup.ts";

describe("ReadinessCheck", () => {
  it("returns ready when every source returns an empty list", async () => {
    const readiness = new ReadinessCheck([
      { getNotReadyReasons: () => [] },
      { getNotReadyReasons: async () => await Promise.resolve([]) },
    ]);

    expect(await readiness.check()).toEqual({ status: "ready" });
  });

  it("lists the reasons in the sources' order, whichever source resolves first", async () => {
    const readiness = new ReadinessCheck([
      { getNotReadyReasons: async () => await Promise.resolve([{ kind: "database_unreachable" }]) },
      { getNotReadyReasons: () => [] },
      { getNotReadyReasons: () => [{ kind: "notes_migrating" }] },
      { getNotReadyReasons: () => [{ kind: "derived_blocked", reason: "nights_dropped" }] },
    ]);

    expect(await readiness.check()).toEqual({
      status: "not_ready",
      reasons: [
        { kind: "database_unreachable" },
        { kind: "notes_migrating" },
        { kind: "derived_blocked", reason: "nights_dropped" },
      ],
    });
  });
});
