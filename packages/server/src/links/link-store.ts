// Stores and resolves short links. docs/query.md (Short links) describes what they're for.
import type { RunLinks } from "@airway/contract/api/procedures";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { canonicalize } from "@airway/contract/query/canonical";
import { toExploreUrl } from "@airway/contract/query/link";
import {
  getHashedText,
  computeShortCode,
  type ShortLinkTarget,
} from "@airway/contract/query/short-code";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { ATTR_AIRWAY_LINK_CODE, ATTR_AIRWAY_LINK_KIND } from "../attributes.ts";
import { shortLinks } from "../notes/schema.ts";
import { getCurrentSpan, Traced } from "../telemetry.ts";

/** Reports that another query or statement already has this code. */
export class CodeCollision extends Error {
  override readonly name = "CodeCollision";
  readonly kind = "code_collision";

  constructor(readonly code: string) {
    super(`short code ${code} already holds a different query`);
  }
}

/** Reports that no link has the code, or that the stored spec no longer parses. */
type LinkMissing = { kind: "not_found" };

type Row = typeof shortLinks.$inferSelect;

/** Returns the target that a row stores, or undefined for a spec that no longer parses. */
export function targetOf(row: Row): ShortLinkTarget | undefined {
  if (row.kind === ShortLinkKind.Sql) {
    return { kind: ShortLinkKind.Sql, text: row.sql ?? "" };
  }

  const parsed = parseSpec(row.spec);

  return parsed.kind === "parsed" ? { kind: ShortLinkKind.Spec, spec: parsed.spec } : undefined;
}

export class LinkStore {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly publicUrl: URL,
  ) {}

  /**
   * Stores `target` under its short code and returns the code. Storing the same target again
   * returns the same code and writes nothing. Throws `CodeCollision` when a different target already
   * has the code, and leaves the stored row unchanged.
   */
  @Traced()
  async shorten(target: ShortLinkTarget): Promise<string> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_LINK_KIND, target.kind);

    const code = await computeShortCode(target);
    span.setAttribute(ATTR_AIRWAY_LINK_CODE, code);

    const content =
      target.kind === ShortLinkKind.Spec
        ? { spec: canonicalize(target.spec) }
        : { sql: target.text.trim() };

    await this.db
      .insert(shortLinks)
      .values({ code, kind: target.kind, ...content })
      .onConflictDoNothing();

    const stored = await this.getStoredTarget(code);
    if (stored === undefined || getHashedText(stored) !== getHashedText(target)) {
      throw new CodeCollision(code);
    }

    return code;
  }

  /** Returns the target stored under `code`. A stored spec goes back through `parseSpec`. */
  @Traced()
  async resolve(code: string): Promise<ShortLinkTarget | LinkMissing> {
    const span = getCurrentSpan();
    span.setAttribute(ATTR_AIRWAY_LINK_CODE, code);

    const target = await this.getStoredTarget(code);
    if (target === undefined) {
      return { kind: "not_found" };
    }

    span.setAttribute(ATTR_AIRWAY_LINK_KIND, target.kind);

    return target;
  }

  /**
   * Returns the target stored under `code`, or undefined when no row has the code or when
   * the row's spec no longer parses.
   */
  private async getStoredTarget(code: string): Promise<ShortLinkTarget | undefined> {
    const [row] = await this.db.select().from(shortLinks).where(eq(shortLinks.code, code));

    return row === undefined ? undefined : targetOf(row);
  }

  private buildShortLink(code: string): string {
    return new URL(`/s/${code}`, this.publicUrl).href;
  }

  /**
   * Returns a builder query's links as absolute URLs. `link` opens the explorer with the spec in
   * the URL, and is null when that URL would be too long.
   */
  buildSpecLinks(spec: QuerySpec, code: string): RunLinks {
    const built = toExploreUrl(spec);

    return {
      link: built.kind === "built" ? new URL(built.url, this.publicUrl).href : null,
      shortLink: this.buildShortLink(code),
    };
  }

  /** Returns a SQL statement's short link as an absolute URL. SQL has no explorer link. */
  buildSqlLinks(code: string): Pick<RunLinks, "shortLink"> {
    return { shortLink: this.buildShortLink(code) };
  }
}
