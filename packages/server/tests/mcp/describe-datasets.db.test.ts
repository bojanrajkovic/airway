import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { expect } from "vitest";
import { z } from "zod";
import { createApp } from "../../src/http/app.ts";
import { alwaysReady, testContext } from "../support/context.ts";
import { call, connect } from "../support/mcp.ts";
import { notesPools } from "../support/notes.ts";

const ZONE = "America/Chicago";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const { nights } = syntheticNights({
  seed: 11,
  nights: 3,
  start: Temporal.PlainDate.from("2030-01-29"),
  zone: ZONE,
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();

const Described = z.object({ derived_version: z.number().nullable(), nights: z.unknown() });

test("describe_datasets and the instructions report what was imported", async ({ databaseUrl }) => {
  const db = await notesPools(databaseUrl);
  const app = createApp(testContext({ db }), { webRoot: undefined, readiness: alwaysReady });
  const before = await connect(async (request) => await app.request(request));
  const empty = await call(before, "describe_datasets", {});

  await withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });
  const after = await connect(async (request) => await app.request(request));
  const loaded = await call(after, "describe_datasets", {});

  expect(Described.parse(JSON.parse(empty.text))).toEqual({ derived_version: null, nights: null });
  expect(before.getInstructions()).toContain("The device model isn't known yet");
  expect(Described.parse(JSON.parse(loaded.text))).toEqual({
    derived_version: DERIVED_VERSION,
    nights: { from: "2030-01-29", to: "2030-01-31" },
  });
  expect(after.getInstructions()).toMatch(/The device is a \S/v);
});
