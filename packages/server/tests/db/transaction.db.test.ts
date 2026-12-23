import { expect } from "vitest";
import { test, withClient } from "@airway/testing/postgres";
import { inTransaction } from "../../src/db/transaction.ts";

test.for([
  { schema: "derived_next", setting: "off" },
  { schema: "derived", setting: "on" },
] as const)(
  "runs with synchronous_commit $setting in $schema",
  async ({ schema, setting }, { databaseUrl }) => {
    await withClient(databaseUrl, async (client) => {
      await inTransaction(client, schema, async () => {
        const { rows } = await client.query("show synchronous_commit");

        expect(rows).toEqual([{ synchronous_commit: setting }]);
      });
    });
  },
);
