import { Channel } from "@airway/contract/author";
import { test } from "@airway/testing/postgres";
import { onTestFinished, expect } from "vitest";
import { createPools } from "../../src/db/pools.ts";
import { HistoryModule } from "../../src/history/module.ts";
import { LinksModule } from "../../src/links/module.ts";
import { ChannelModule } from "../../src/runtime/channel.ts";
import { testCore } from "../support/core.ts";

/**
 * Runs a query through a channel's `SqlService` and returns the rows, which hold the connection's
 * application name.
 */
async function poolOf(databaseUrl: string, channel: Channel): Promise<unknown> {
  const core = testCore();
  const pools = createPools({ databaseUrl }, core.logger);
  onTestFinished(async () => {
    await pools[Symbol.asyncDispose]();
  });
  const { sql } = new ChannelModule(
    core,
    pools,
    new LinksModule(core, pools),
    new HistoryModule(core, pools),
    channel,
  );

  const result = await sql.run("select current_setting('application_name')", {
    cap: 1,
    signal: new AbortController().signal,
  });

  return result._unsafeUnwrap().rows;
}

test("runs the web channel's queries on the api pool", async ({ databaseUrl }) => {
  expect(await poolOf(databaseUrl, Channel.Web)).toEqual([["airway-api"]]);
});

test("runs the MCP channel's queries on the agent pool", async ({ databaseUrl }) => {
  expect(await poolOf(databaseUrl, Channel.Mcp)).toEqual([["airway-agent"]]);
});
