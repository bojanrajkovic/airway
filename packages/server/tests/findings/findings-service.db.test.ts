import { Channel, type Author } from "@airway/contract/author";
import { DERIVED_VERSION } from "@airway/contract/derived/ddl";
import { findings as findingsTable, findingSnapshots, notes } from "@airway/contract/notes/schema";
import { NoteCategory, ShortLinkKind } from "@airway/contract/notes/values";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import { loadDerived } from "@airway/synthetic/load";
import { syntheticNights } from "@airway/synthetic/model";
import { Patient } from "@airway/synthetic/patients";
import { synthesize } from "@airway/synthetic/synthesize";
import { test, withClient } from "@airway/testing/postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { pino } from "pino";
import { describe, expect } from "vitest";
import { FindingsService, SQL_QUERY_MESSAGE } from "../../src/findings/findings-service.ts";
import { LinkService } from "../../src/links/link-service.ts";
import { QueryService } from "../../src/query/query-service.ts";
import { QueryRunner } from "../../src/query/run.ts";
import { notesPools } from "../support/notes.ts";

const ZONE = "America/New_York";
const arrivedAt = Temporal.Instant.from("2030-03-01T12:00:00Z");
const START = Temporal.PlainDate.from("2030-01-31");
const LAST = START.add({ days: 2 });
const { nights } = syntheticNights({
  seed: 11,
  nights: 3,
  start: START,
  zone: ZONE,
})._unsafeUnwrap();
const { rows } = synthesize(nights, ZONE, { patient: Patient.Child, arrivedAt })._unsafeUnwrap();
// Noon in New York on the day after the third night, so that night is last night.
const NOW = LAST.add({ days: 1 })
  .toZonedDateTime({ timeZone: ZONE, plainTime: "12:00" })
  .toInstant();

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const BODY = "Most events fall in the first hours of the night.";
const never = (): AbortSignal => new AbortController().signal;
const parsed = (nightRange: QuerySpec["nights"]): QuerySpec =>
  parseSpec({ v: 1, dataset: "events", nights: nightRange, breakdowns: ["type"] })._unsafeUnwrap();
const FIXED = parsed({ from: START.toString(), to: LAST.toString() });

type Harness = { findings: FindingsService; links: LinkService; db: NodePgDatabase };

let loading: Promise<void> | undefined = undefined;

/** Loads the synthetic nights once, empties the notes tables, and builds the service on real services. */
async function harness(databaseUrl: string): Promise<Harness> {
  loading ??= withClient(databaseUrl, async (client) => {
    await loadDerived(client, rows, { builtAt: arrivedAt });
  });
  await loading;

  const pools = await notesPools(databaseUrl);
  const logger = pino({ level: "silent" });
  const { db } = pools.write;
  const links = new LinkService(db, new URL("https://airway.example.test"), logger);
  const query = new QueryService(new QueryRunner({ db: pools, logger }, "agent"), () => NOW, ZONE);
  const findings = new FindingsService(db, {
    links,
    query: { [Channel.Web]: query, [Channel.Mcp]: query },
    clock: () => NOW,
    logger,
  });

  return { findings, links, db };
}

const shorten = async (links: LinkService, spec: QuerySpec): Promise<string> =>
  (await links.shorten({ kind: ShortLinkKind.Spec, spec }))._unsafeUnwrap();

async function counts(db: NodePgDatabase): Promise<number[]> {
  return await Promise.all([
    db.$count(notes),
    db.$count(findingsTable),
    db.$count(findingSnapshots),
  ]);
}

describe("FindingsService.save", { timeout: 30_000 }, () => {
  test("writes one note, one finding, and one snapshot", async ({ databaseUrl }) => {
    const { findings, links, db } = await harness(databaseUrl);
    const shortCode = await shorten(links, FIXED);

    const saved = (await findings.save({ shortCode, body: BODY }, AGENT, never()))._unsafeUnwrap();
    const finding = (await findings.get(saved.note.id))._unsafeUnwrap();

    expect(await counts(db)).toEqual([1, 1, 1]);
    expect(saved.note).toMatchObject({
      firstNight: START,
      lastNight: LAST,
      category: NoteCategory.Finding,
      body: BODY,
      authorEmail: AGENT.email,
      authorChannel: Channel.Mcp,
    });
    expect(saved.rowCount).toBeGreaterThan(0);
    expect(finding.note).toEqual(saved.note);
    expect(finding.shortCode).toBe(shortCode);
    expect(finding.snapshots).toHaveLength(1);
    expect(finding.snapshots[0]).toMatchObject({ derivedVersion: DERIVED_VERSION, ranAt: NOW });
    expect(finding.snapshots[0].result.columns).toMatchObject([
      { key: "b0", label: "type", kind: "enum" },
      { key: "c0", label: "COUNT", kind: "integer" },
    ]);
    expect(finding.snapshots[0].result.rows).toHaveLength(saved.rowCount);
    expect(finding.snapshots[0].result.truncated).toBe(saved.truncated);
  });

  test("saves a {last: n} query with the nights that the run read", async ({ databaseUrl }) => {
    const { findings, links } = await harness(databaseUrl);
    const shortCode = await shorten(links, parsed({ last: 2 }));

    const { note } = (
      await findings.save({ shortCode, body: BODY }, AGENT, never())
    )._unsafeUnwrap();
    const finding = (await findings.get(note.id))._unsafeUnwrap();
    const target = (await links.resolve(finding.shortCode))._unsafeUnwrap();

    expect(note).toMatchObject({ firstNight: LAST.subtract({ days: 1 }), lastNight: LAST });
    expect(finding.shortCode).not.toBe(shortCode);
    expect(target).toMatchObject({
      spec: { nights: { from: LAST.subtract({ days: 1 }).toString(), to: LAST.toString() } },
    });
  });

  test("stores a null last night for a query over one night", async ({ databaseUrl }) => {
    const { findings, links } = await harness(databaseUrl);
    const shortCode = await shorten(links, parsed({ last: 1 }));

    const { note } = (
      await findings.save({ shortCode, body: BODY }, AGENT, never())
    )._unsafeUnwrap();

    expect(note).toMatchObject({ firstNight: LAST, lastNight: null });
  });

  test("saves nothing for a SQL code, an unknown code, or a failed run", async ({
    databaseUrl,
  }) => {
    const { findings, links, db } = await harness(databaseUrl);
    const sqlCode = (
      await links.shorten({ kind: ShortLinkKind.Sql, text: "select 1" })
    )._unsafeUnwrap();
    const shortCode = await shorten(links, FIXED);

    const sql = await findings.save({ shortCode: sqlCode, body: BODY }, AGENT, never());
    const unknown = await findings.save({ shortCode: "0000000000", body: BODY }, AGENT, never());
    const cancelled = await findings.save({ shortCode, body: BODY }, AGENT, AbortSignal.abort());

    expect(sql._unsafeUnwrapErr()).toEqual({ kind: "invalid", message: SQL_QUERY_MESSAGE });
    expect(unknown._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
    expect(cancelled._unsafeUnwrapErr()).toEqual({ kind: "cancelled" });
    expect(await counts(db)).toEqual([0, 0, 0]);
  });
});

describe("FindingsService.get", { timeout: 30_000 }, () => {
  test("returns not_found for a note in another category and for an unknown ID", async ({
    databaseUrl,
  }) => {
    const { findings, db } = await harness(databaseUrl);
    const [note] = await db
      .insert(notes)
      .values({
        firstNight: START,
        category: NoteCategory.Illness,
        body: "A cold.",
        authorEmail: AGENT.email,
        authorName: AGENT.name,
        authorChannel: AGENT.channel,
      })
      .returning({ id: notes.id });

    expect((await findings.get(note?.id ?? 0))._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
    expect((await findings.get(404_404))._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
  });
});

describe("FindingsService.runNow", { timeout: 30_000 }, () => {
  test("returns the live result without saving it", async ({ databaseUrl }) => {
    const { findings, links, db } = await harness(databaseUrl);
    const shortCode = await shorten(links, FIXED);
    const { note } = (
      await findings.save({ shortCode, body: BODY }, AGENT, never())
    )._unsafeUnwrap();
    const [stored] = (await findings.get(note.id))._unsafeUnwrap().snapshots;

    const live = (await findings.runNow(note.id, Channel.Web, never()))._unsafeUnwrap();

    expect(live).toEqual(stored);
    expect(await counts(db)).toEqual([1, 1, 1]);
  });

  test("returns not_found for an unknown ID", async ({ databaseUrl }) => {
    const { findings } = await harness(databaseUrl);

    expect((await findings.runNow(404_404, Channel.Web, never()))._unsafeUnwrapErr()).toEqual({
      kind: "not_found",
    });
  });
});
