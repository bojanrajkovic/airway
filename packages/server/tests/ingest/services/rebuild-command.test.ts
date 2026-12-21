import { expect, test } from "vitest";
import { runRebuildCommand } from "../../../src/ingest/services/rebuild-command.ts";
import { testContext } from "../../support/context.ts";

test("returns 2 for an unknown flag before it touches the database", async () => {
  expect(await runRebuildCommand(testContext(), ["--force"])).toBe(2);
});
