import { transformer } from "@airway/contract/transformer";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { expect } from "vitest";
import { z } from "zod";
import { createApp } from "../../src/http/app.ts";
import { alwaysReady, testContext } from "../support/context.ts";
import { notesPools } from "../support/notes.ts";

const ZONE = "America/Chicago";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const { nights } = syntheticNights({
  seed: 11,
  nights: 1,
  start: Temporal.PlainDate.from("2030-01-31"),
  zone: ZONE,
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();

const Success = z.object({ result: z.object({ data: z.unknown() }) });
const Run = z.object({
  groups: z.array(z.object({ totals: z.array(z.unknown()) })),
  link: z.string(),
  shortLink: z.string(),
});

test(
  "query.run over /trpc returns the result with both links and records one history row",
  { timeout: 30_000 },
  async ({ databaseUrl }) => {
    const db = await notesPools(databaseUrl);
    await withClient(databaseUrl, async (client) => {
      await loadDerived(client, rows, { builtAt: arrivedAt });
    });
    const app = createApp(testContext({ db }), { webRoot: undefined, readiness: alwaysReady });

    const response = await app.request("/trpc/query.run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        transformer.serialize({
          v: 1,
          dataset: "events",
          nights: { from: "2030-01-31", to: "2030-01-31" },
        }),
      ),
    });
    const body = Success.parse(await response.json());
    const result = Run.parse(transformer.parse(JSON.stringify(body.result.data)));
    const history = await withClient(
      databaseUrl,
      async (client) =>
        await client.query<{ short_code: string; author_channel: string; row_count: number }>(
          "select short_code, author_channel, row_count from notes.query_history",
        ),
    );

    expect(response.status).toBe(200);
    expect(result.groups).toEqual([{ totals: [rows.events.length] }]);
    expect(result.link).toMatch(/^https:\/\/airway\.example\.test\/explore\?q=/v);
    expect(history.rows).toEqual([
      { short_code: result.shortLink.slice(-10), author_channel: "web", row_count: 1 },
    ]);
  },
);
