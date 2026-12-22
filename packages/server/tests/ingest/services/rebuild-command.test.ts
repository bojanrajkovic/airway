import { expect, test } from "vitest";
import { IngestModule } from "../../../src/ingest/module.ts";
import { noNightWorkers, testCore, testDb } from "../../support/core.ts";

test("returns 2 for an unknown flag before it touches the database", async () => {
  const { rebuildCommand } = new IngestModule(testCore(), testDb().write.pool, noNightWorkers);

  expect(await rebuildCommand.run(["--force"])).toBe(2);
});
