import { ShortLinkKind } from "@airway/contract/notes/values";
import { shortCode } from "@airway/contract/query/short-code";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import { test, withClient } from "@airway/testing/postgres";
import { pino } from "pino";
import { describe, expect } from "vitest";
import { LinkService } from "../../src/links/link-service.ts";
import { notesPools } from "../support/notes.ts";

const PUBLIC_URL = new URL("https://airway.example.test");

async function linksOn(databaseUrl: string): Promise<LinkService> {
  const pools = await notesPools(databaseUrl);

  return new LinkService(pools.write.db, PUBLIC_URL, pino({ level: "silent" }));
}

const parsed = (clauses: Record<string, unknown>): QuerySpec =>
  parseSpec({ v: 1, dataset: "events", nights: { last: 7 }, ...clauses })._unsafeUnwrap();

type StoredLink = { code: string; kind: string; sql: string | null };

const storedRows = async (databaseUrl: string): Promise<StoredLink[]> =>
  await withClient(databaseUrl, async (client) => {
    const result = await client.query<StoredLink>(
      "select code, kind, sql from notes.short_links order by code",
    );

    return result.rows;
  });

describe("LinkService", () => {
  test("gives the same spec written in two key orders one code and one row", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const one = parseSpec({
      v: 1,
      dataset: "events",
      nights: { last: 7 },
      breakdowns: ["type"],
    })._unsafeUnwrap();
    const other = parseSpec({
      breakdowns: ["type"],
      nights: { last: 7 },
      dataset: "events",
      v: 1,
    })._unsafeUnwrap();

    const codes = [
      (await links.shorten({ kind: ShortLinkKind.Spec, spec: one }))._unsafeUnwrap(),
      (await links.shorten({ kind: ShortLinkKind.Spec, spec: other }))._unsafeUnwrap(),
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
      Array.from({ length: 10 }, async () => (await links.shorten(target))._unsafeUnwrap()),
    );

    expect(new Set(codes).size).toBe(1);
    expect(await storedRows(databaseUrl)).toEqual([
      { code: codes[0], kind: "sql", sql: "select 1" },
    ]);
  });

  test("resolves a code to the spec or the statement that it stores", async ({ databaseUrl }) => {
    const links = await linksOn(databaseUrl);
    const spec = parsed({ breakdowns: ["type"] });
    const specCode = (await links.shorten({ kind: ShortLinkKind.Spec, spec }))._unsafeUnwrap();
    const sqlCode = (
      await links.shorten({ kind: ShortLinkKind.Sql, text: "  select 1  " })
    )._unsafeUnwrap();

    expect((await links.resolve(specCode))._unsafeUnwrap()).toEqual({ kind: "spec", spec });
    expect((await links.resolve(sqlCode))._unsafeUnwrap()).toEqual({
      kind: "sql",
      text: "select 1",
    });
  });

  test("resolves an unknown code to not_found", async ({ databaseUrl }) => {
    const links = await linksOn(databaseUrl);

    expect((await links.resolve("0123456789"))._unsafeUnwrapErr()).toEqual({ kind: "not_found" });
  });

  test("returns code_collision and keeps the stored row when the code already holds another statement", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const target = { kind: ShortLinkKind.Sql, text: "select 1" } as const;
    const code = await shortCode(target);
    await withClient(databaseUrl, async (client) => {
      await client.query(
        "insert into notes.short_links (code, kind, sql) values ($1, 'sql', 'select 2')",
        [code],
      );
    });

    const result = await links.shorten(target);

    expect(result._unsafeUnwrapErr()).toEqual({
      kind: "code_collision",
      message: `short code ${code} already holds a different query`,
    });
    expect(await storedRows(databaseUrl)).toEqual([{ code, kind: "sql", sql: "select 2" }]);
  });

  test("builds absolute links, with no explorer link for a spec that is too long for a URL", async ({
    databaseUrl,
  }) => {
    const links = await linksOn(databaseUrl);
    const short = parsed({});
    const long = parsed({
      filters: Array.from({ length: 20 }, (_, filter) => ({
        column: "session",
        op: "in",
        value: Array.from({ length: 50 }, (_unused, index) => 1_000_000 + filter * 100 + index),
      })),
    });

    const { link, shortLink } = links.forSpec(short, "0123456789");

    expect(link).toMatch(/^https:\/\/airway\.example\.test\/explore\?q=%7B/v);
    expect(shortLink).toBe("https://airway.example.test/s/0123456789");
    expect(links.forSpec(long, "0123456789").link).toBeNull();
    expect(links.forSql("0123456789")).toEqual({
      shortLink: "https://airway.example.test/s/0123456789",
    });
  });
});
