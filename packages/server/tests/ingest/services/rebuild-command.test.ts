import { expect, test } from "vitest";
import { IngestModule } from "../../../src/ingest/module.ts";
import { noThreads, testCore, testDb } from "../../support/core.ts";

test("returns 2 for an unknown flag before it touches the database", async () => {
  const { rebuildCommand } = new IngestModule(testCore(), testDb().write.pool, noThreads);

  expect(await rebuildCommand.run(["--force"])).toBe(2);
});
