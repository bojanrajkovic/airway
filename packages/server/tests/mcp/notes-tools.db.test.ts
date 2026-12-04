import { agentResult } from "@airway/contract/api/agent";
import { test } from "@airway/testing/postgres";
import { expect } from "vitest";
import { createApp } from "../../src/http/app.ts";
import { alwaysReady, testContext } from "../support/context.ts";
import { call, connect } from "../support/mcp.ts";
import { notesPools } from "../support/notes.ts";

test("list_notes returns a note that add_note stored, with the agent as its author", async ({
  databaseUrl,
}) => {
  const db = await notesPools(databaseUrl);
  const app = createApp(testContext({ db }), { webRoot: undefined, readiness: alwaysReady });
  const client = await connect(async (request) => await app.request(request));

  const added = await call(client, "add_note", {
    first_night: "2030-01-15",
    category: "illness",
    body: "A cold, with a blocked nose.",
  });
  const listed = await call(client, "list_notes", { from: "2030-01-01", to: "2030-01-31" });

  expect(added.isError).toBe(false);
  expect(JSON.parse(added.text)).toMatchObject({
    link: expect.stringMatching(/\/notes\/\d+$/v) as unknown,
  });
  expect(agentResult.parse(JSON.parse(listed.text)).rows).toEqual([
    [
      expect.any(Number),
      "2030-01-15",
      null,
      "day",
      null,
      null,
      "illness",
      "Agent for Sam",
      "A cold, with a blocked nose.",
      28,
    ],
  ]);
});
