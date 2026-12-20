import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { expect, onTestFinished } from "vitest";
import { test } from "@airway/testing/postgres";
import { parseConfig } from "../../../src/config.ts";
import { createPools } from "../../../src/db/pools.ts";
import { countDerived } from "../../../src/ingest/tables/counts.ts";
import { inThreadNightPool } from "../../support/cpap-folder.ts";
import { testContext } from "../../support/context.ts";
import { testIngest } from "../../support/ingest.ts";

// Loads the settings the way `pnpm dev` does. process.loadEnvFile skips a variable that's already set, so shell values override .env, and
// .env overrides .env.example.
for (const file of [".env", ".env.example"]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const EXPECTED =
  process.env["AIRWAY_EXPECTED"] ?? join(homedir(), ".config", "airway", "expected-counts.json");

test(
  "rebuilds the CPAP data folder and matches the expected counts",
  // The test computes every night of a real folder in this thread, which takes minutes.
  { timeout: 30 * 60_000 },
  async ({ databaseUrl }) => {
    const config = parseConfig({ ...process.env, DATABASE_URL: databaseUrl }).match(
      (parsed) => parsed,
      (problems) => {
        throw new Error(`invalid settings in .env:\n${problems.join("\n")}`);
      },
    );
    const db = createPools(config, pino({ level: "silent" }));
    onTestFinished(async () => {
      await db[Symbol.asyncDispose]();
    });
    const base = testContext({ config, db, clock: () => Temporal.Now.instant() });
    const ctx = { ...base, nightPool: inThreadNightPool(base) };

    const summary = await testIngest(ctx, db.write.pool)
      .rebuilder.run({
        allowDroppedNights: false,
        lockTimeout: Temporal.Duration.from({ seconds: 1 }),
      })
      .match(
        (value) => value,
        (error) => {
          // The rebuild fails with str_not_ready if any file in the folder changed in the last 2 minutes.
          throw new Error(`rebuild failed: ${JSON.stringify(error)}`);
        },
      );
    const counts = await countDerived(db.write.pool, "derived").match(
      (value) => value,
      (error) => {
        throw new Error(`counting failed: ${JSON.stringify(error)}`);
      },
    );

    // The first run writes the file, and `pnpm check:real -u` overwrites it with changed counts.
    await expect(
      `${JSON.stringify({ failedNights: summary.failed.length, ...counts }, null, 2)}\n`,
    ).toMatchFileSnapshot(EXPECTED);
  },
);
