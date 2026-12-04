import { agentResult } from "@airway/contract/api/agent";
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

const ZONE = "America/Chicago";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const { nights } = syntheticNights({
  seed: 11,
  nights: 2,
  start: Temporal.PlainDate.from("2030-01-30"),
  zone: ZONE,
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();

test(
  "run_query returns one row per night with both links and records the run as an agent's",
  { timeout: 30_000 },
  async ({ databaseUrl }) => {
    const db = await notesPools(databaseUrl);
    await withClient(databaseUrl, async (client) => {
      await loadDerived(client, rows, { builtAt: arrivedAt });
    });
    const app = createApp(testContext({ db }), { webRoot: undefined, readiness: alwaysReady });
    const client = await connect(async (request) => await app.request(request));

    const { text, isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { from: "2030-01-30", to: "2030-01-31" },
      granularity: "night",
    });
    const result = agentResult.parse(JSON.parse(text));
    const history = await withClient(
      databaseUrl,
      async (found) =>
        await found.query<{ author_channel: string }>(
          "select author_channel from notes.query_history",
        ),
    );

    expect(isError).toBe(false);
    expect(result.columns).toEqual(["bucket", "COUNT"]);
    expect(result.rows.map(([bucket]) => bucket)).toEqual(["2030-01-30", "2030-01-31"]);
    expect(result.rows.reduce((sum, [, count]) => sum + Number(count), 0)).toBe(rows.events.length);
    expect(result.link).toMatch(/^https:\/\/airway\.example\.test\/explore\?q=/v);
    expect(result.short_link).toMatch(/^https:\/\/airway\.example\.test\/s\//v);
    expect(history.rows).toEqual([{ author_channel: "mcp" }]);
  },
);
