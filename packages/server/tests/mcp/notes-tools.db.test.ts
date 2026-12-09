import { agentResult } from "@airway/contract/api/agent";
import { findingSnapshots } from "@airway/contract/notes/schema";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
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

test(
  "save_finding stores the rows that run_query returned for the query",
  { timeout: 30_000 },
  async ({ databaseUrl }) => {
    const zone = "America/Chicago";
    const start = Temporal.PlainDate.from("2030-01-29");
    const { nights } = syntheticNights({ seed: 11, nights: 3, start, zone })._unsafeUnwrap();
    const { rows } = synthesize(nights, zone, {
      patient: Patient.Child,
      arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
    })._unsafeUnwrap();
    await withClient(databaseUrl, async (client) => {
      await loadDerived(client, rows, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
    });
    const db = await notesPools(databaseUrl);
    const app = createApp(testContext({ db }), { webRoot: undefined, readiness: alwaysReady });
    const client = await connect(async (request) => await app.request(request));

    const ran = await call(client, "run_query", {
      dataset: "events",
      nights: { from: "2030-01-29", to: "2030-01-31" },
      breakdowns: ["type"],
    });
    const query = agentResult.parse(JSON.parse(ran.text));
    const saved = await call(client, "save_finding", {
      short_link: query.short_link,
      body: "Most events are hypopneas.",
    });
    const [snapshot] = await db.write.db.select().from(findingSnapshots);

    expect(saved.isError).toBe(false);
    expect(JSON.parse(saved.text)).toMatchObject({
      link: expect.stringMatching(/\/notes\/\d+$/v) as unknown,
      first_night: "2030-01-29",
      last_night: "2030-01-31",
      row_count: query.rows.length,
      truncated: false,
    });
    expect(query.rows.length).toBeGreaterThan(0);
    expect(snapshot?.result).toMatchObject({ rows: query.rows, truncated: false });
    expect(snapshot?.result.columns.map(({ label }) => label)).toEqual(query.columns);
  },
);
