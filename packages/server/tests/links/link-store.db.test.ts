import { ShortLinkKind } from "@airway/contract/notes/values";
import { computeShortCode } from "@airway/contract/query/short-code";
import { querySpec, type QuerySpec } from "@airway/contract/query/spec";
import { test, withClient } from "@airway/testing/postgres";
import { describe, expect } from "vitest";
import { CodeCollision, LinkStore } from "../../src/links/link-store.ts";
import { notesDb } from "../support/notes.ts";

const PUBLIC_URL = new URL("https://airway.example.test");

async function linksOn(databaseUrl: string): Promise<LinkStore> {
  const db = await notesDb(databaseUrl);

  return new LinkStore(db.write.db, PUBLIC_URL);
}

const parsed = (clauses: Record<string, unknown>): QuerySpec =>
  querySpec.parse({ v: 2, dataset: "events", nights: { last: 7 }, ...clauses });

type StoredLink = { code: string; kind: string; sql: string | null };

const storedRows = async (databaseUrl: string): Promise<StoredLink[]> =>
  await withClient(databaseUrl, async (client) => {
    const result = await client.query<StoredLink>(
      "select code, kind, sql from notes.short_links order by code",
    );

    return result.rows;
  });

describe("LinkStore", () => {
  test("gives the same spec written in two key orders one code and one row", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const one = querySpec.parse({
      v: 2,
      dataset: "events",
      nights: { last: 7 },
      breakdowns: ["type"],
    });
    const other = querySpec.parse({
      breakdowns: ["type"],
      nights: { last: 7 },
      dataset: "events",
      v: 2,
    });

    const codes = [
      await links.shorten({ kind: ShortLinkKind.Spec, spec: one }),
      await links.shorten({ kind: ShortLinkKind.Spec, spec: other }),
    ];

    expect(codes[0]).toBe(codes[1]);
    expect(await storedRows(databaseUrl)).toHaveLength(1);
  });

  test("leaves one row after ten concurrent calls with the same statement", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const target = { kind: ShortLinkKind.Sql, text: "select 1" } as const;

    const codes = await Promise.all(
      Array.from({ length: 10 }, async () => await links.shorten(target)),
    );

    expect(new Set(codes).size).toBe(1);
    expect(await storedRows(databaseUrl)).toEqual([
      { code: codes[0], kind: "sql", sql: "select 1" },
    ]);
  });

  test("resolves a code to the spec or the statement that it stores", async ({ databaseUrl }) => {
    const links = await linksOn(databaseUrl);
    const spec = parsed({ breakdowns: ["type"] });
    const specCode = await links.shorten({ kind: ShortLinkKind.Spec, spec });
    const sqlCode = await links.shorten({ kind: ShortLinkKind.Sql, text: "  select 1  " });

    expect(await links.resolve(specCode)).toEqual({ kind: "spec", spec });
    expect(await links.resolve(sqlCode)).toEqual({
      kind: "sql",
      text: "select 1",
    });
  });

  test("resolves a code whose stored spec is version 1", async ({ databaseUrl }) => {
    const links = await linksOn(databaseUrl);
    const filter = { column: "type", op: "exists" };
    const stored = {
      v: 1,
      dataset: "events",
      nights: { last: 7 },
      filters: [filter, { ...filter, column: "duration" }],
      filter_combination: "OR",
    };
    await withClient(databaseUrl, async (client) => {
      await client.query(
        "insert into notes.short_links (code, kind, spec) values ('0123456789', 'spec', $1)",
        [stored],
      );
    });

    expect(await links.resolve("0123456789")).toEqual({
      kind: "spec",
      spec: parsed({ where: { or: stored.filters } }),
    });
  });

  test("resolves an unknown code to not_found", async ({ databaseUrl }) => {
    const links = await linksOn(databaseUrl);

    expect(await links.resolve("0123456789")).toEqual({ kind: "not_found" });
  });

  test("throws CodeCollision and leaves the stored row unchanged when another statement already has the code", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const target = { kind: ShortLinkKind.Sql, text: "select 1" } as const;
    const code = await computeShortCode(target);
    await withClient(databaseUrl, async (client) => {
      await client.query(
        "insert into notes.short_links (code, kind, sql) values ($1, 'sql', 'select 2')",
        [code],
      );
    });

    await expect(links.shorten(target)).rejects.toThrow(new CodeCollision(code));
    expect(await storedRows(databaseUrl)).toEqual([{ code, kind: "sql", sql: "select 2" }]);
  });

  test("builds absolute links, with no explorer link for a spec that is too long for a URL", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const short = parsed({});
    const long = parsed({
      where: {
        and: Array.from({ length: 20 }, (_, filter) => ({
          column: "session",
          op: "in",
          value: Array.from({ length: 50 }, (_unused, index) => 1_000_000 + filter * 100 + index),
        })),
      },
    });

    const { link, shortLink } = links.buildSpecLinks(short, "0123456789");

    expect(link).toMatch(/^https:\/\/airway\.example\.test\/explore\?q=%7B/v);
    expect(shortLink).toBe("https://airway.example.test/s/0123456789");
    expect(links.buildSpecLinks(long, "0123456789").link).toBeNull();
    expect(links.buildSqlLinks("0123456789")).toEqual({
      shortLink: "https://airway.example.test/s/0123456789",
    });
  });
});
