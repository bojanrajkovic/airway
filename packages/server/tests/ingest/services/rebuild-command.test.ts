import { expect, test } from "vitest";
import { testContext } from "../../support/context.ts";
import { testIngest } from "../../support/ingest.ts";

test("returns 2 for an unknown flag before it touches the database", async () => {
  const ctx = testContext();

  expect(await testIngest(ctx, ctx.db.write.pool).rebuildCommand.run(["--force"])).toBe(2);
});
