import { agentResult } from "@airway/contract/api/agent";
import { Channel } from "@airway/contract/author";
import { NoteId } from "@airway/contract/notes/inputs";
import { loadDerived } from "@airway/synthetic/load";
import { generateSyntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import { expect } from "vitest";
import { z } from "zod";
import { findingSnapshots, notes } from "../../src/notes/schema.ts";
import { alwaysReady, testApp, testCore } from "../support/core.ts";
import { call, connect } from "../support/mcp.ts";
import { notesDb } from "../support/notes.ts";

const edited = z.object({ updated_at: z.string() });
const earlier = edited.extend({ body: z.string() });

test("list_notes returns a note that add_note stored, with the agent as its author", async ({
  databaseUrl,
}) => {
  const db = await notesDb(databaseUrl);
  const app = testApp(testCore(), db, { webRoot: undefined, checkReadiness: alwaysReady });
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

test("update_note edits the note that get_note returned, and rejects a second edit that sends the same `updated_at`", async ({
  databaseUrl,
}) => {
  const db = await notesDb(databaseUrl);
  const app = testApp(testCore(), db, { webRoot: undefined, checkReadiness: alwaysReady });
  const client = await connect(async (request) => await app.request(request));
  const getNote = async (): Promise<unknown> =>
    JSON.parse((await call(client, "get_note", { id })).text);
  const added = await call(client, "add_note", {
    first_night: "2030-01-15",
    last_night: "2030-01-16",
    category: "illness",
    body: "A cold.",
  });
  const { id } = NoteId.loose().parse(JSON.parse(added.text));

  // The test edits the note before it calls get_note, so that the next call sends an `updated_at`
  // that the test parsed from JSON.
  await call(client, "update_note", { id, loaded_updated_at: null, body: "A bad cold." });
  const { updated_at: loaded } = edited.parse(await getNote());
  const saved = await call(client, "update_note", {
    id,
    loaded_updated_at: loaded,
    last_night: null,
  });
  const late = await call(client, "update_note", {
    id,
    loaded_updated_at: loaded,
    body: "Too late.",
  });
  const [stored] = await db.write.db.select().from(notes);

  expect(saved.isError).toBe(false);
  expect(late).toEqual({
    text: "The note has changed since you called get_note. Call get_note again and apply the change to the new text.",
    isError: true,
  });
  expect(await getNote()).toMatchObject({
    id,
    first_night: "2030-01-15",
    last_night: null,
    author: "Agent for Sam",
    updated_at: edited.parse(JSON.parse(saved.text)).updated_at,
    body: "A bad cold.",
  });
  expect(stored?.updatedByChannel).toBe(Channel.Mcp);
});

test("an agent puts an earlier version's text back, and the replaced text becomes a version", async ({
  databaseUrl,
}) => {
  const db = await notesDb(databaseUrl);
  const app = testApp(testCore(), db, { webRoot: undefined, checkReadiness: alwaysReady });
  const client = await connect(async (request) => await app.request(request));
  const added = await call(client, "add_note", {
    first_night: "2030-01-15",
    category: "illness",
    body: "A cold.",
  });
  const { id } = NoteId.loose().parse(JSON.parse(added.text));
  // Returns each version's ID, editor, and text.
  const listVersions = async (): Promise<unknown[][]> => {
    const { columns, rows } = agentResult.parse(
      JSON.parse((await call(client, "list_note_versions", { id })).text),
    );

    return rows.map((row) =>
      ["version_id", "saved_by", "body"].map((name) => row[columns.indexOf(name)]),
    );
  };

  await call(client, "update_note", { id, loaded_updated_at: null, body: "Wrong." });
  const [, original] = await listVersions();
  const old = earlier.parse(
    JSON.parse((await call(client, "get_note", { id, version_id: original?.[0] })).text),
  );
  const restored = await call(client, "update_note", {
    id,
    loaded_updated_at: old.updated_at,
    body: old.body,
  });

  expect(restored.isError).toBe(false);
  expect(await listVersions()).toEqual([
    [null, "Agent for Sam", "A cold."],
    [expect.any(Number), "Agent for Sam", "Wrong."],
    [expect.any(Number), "Agent for Sam", "A cold."],
  ]);
});

test(
  "save_finding stores the rows that run_query returned for the query",
  { timeout: 30_000 },
  async ({ databaseUrl }) => {
    const zone = "America/Chicago";
    const start = Temporal.PlainDate.from("2030-01-29");
    const { nights } = generateSyntheticNights({ seed: 11, nights: 3, start, zone });
    const { rows } = synthesize(nights, zone, {
      patient: Patient.Child,
      arrivedAt: Temporal.Instant.from("2030-03-01T12:00:00Z"),
    });
    await withClient(databaseUrl, async (client) => {
      await loadDerived(client, rows, { builtAt: Temporal.Instant.from("2030-03-01T12:00:00Z") });
    });
    const db = await notesDb(databaseUrl);
    const app = testApp(testCore(), db, { webRoot: undefined, checkReadiness: alwaysReady });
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
