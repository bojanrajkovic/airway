// Stores and resolves short links. docs/query.md (Short links) describes codes and collisions.
import type { RunLinks } from "@airway/contract/api/procedures";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { shortLinks } from "@airway/contract/notes/schema";
import { canonicalize } from "@airway/contract/query/canonical";
import { toExploreUrl } from "@airway/contract/query/link";
import { hashedText, shortCode, type ShortLinkTarget } from "@airway/contract/query/short-code";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { err, ok, ResultAsync, type Result } from "neverthrow";
import { ATTR_AIRWAY_LINK_CODE, ATTR_AIRWAY_LINK_KIND } from "../attributes.ts";
import type { Logger } from "../logger.ts";
import { inSpanAsync } from "../telemetry.ts";

export type LinkError =
  /** Another query or statement already has this code. */
  | { kind: "code_collision"; message: string }
  /** The database couldn't be reached, or the statement failed. */
  | { kind: "unavailable"; cause: unknown };

/** `resolve` returns this when no link has the code, or when the stored spec no longer parses. */
export type NotFound = { kind: "not_found" };

export type ResolveError = LinkError | NotFound;

type Row = typeof shortLinks.$inferSelect;

/** Returns the target that a row stores, or undefined for a spec that no longer parses. */
export function targetOf(row: Row): ShortLinkTarget | undefined {
  if (row.kind === ShortLinkKind.Sql) {
    return { kind: ShortLinkKind.Sql, text: row.sql ?? "" };
  }

  return parseSpec(row.spec)
    .map((spec): ShortLinkTarget => ({ kind: ShortLinkKind.Spec, spec }))
    .unwrapOr(undefined);
}

export class LinkService {
  private readonly log: Logger;

  constructor(
    private readonly db: NodePgDatabase,
    private readonly publicUrl: URL,
    logger: Logger,
  ) {
    this.log = logger.child({ module: "links" });
  }

  private attempt<T>(work: Promise<T>): ResultAsync<T, LinkError> {
    return ResultAsync.fromPromise(work, (cause): LinkError => {
      this.log.error({ err: cause }, "short link statement failed");

      return { kind: "unavailable", cause };
    });
  }

  /**
   * Stores `target` under its short code and returns the code. Storing the same target again
   * returns the same code and writes nothing. Returns `code_collision` when the code already
   * holds a different target, and leaves the stored row unchanged.
   */
  shorten(target: ShortLinkTarget): ResultAsync<string, LinkError> {
    return inSpanAsync("links.shorten", (span) => {
      span.setAttribute(ATTR_AIRWAY_LINK_KIND, target.kind);

      return this.attempt(shortCode(target)).andThen((code) => {
        span.setAttribute(ATTR_AIRWAY_LINK_CODE, code);

        const content =
          target.kind === ShortLinkKind.Spec
            ? { spec: canonicalize(target.spec) }
            : { sql: target.text.trim() };

        return this.attempt(
          this.db
            .insert(shortLinks)
            .values({ code, kind: target.kind, ...content })
            .onConflictDoNothing()
            .then(
              async () => await this.db.select().from(shortLinks).where(eq(shortLinks.code, code)),
            ),
        ).andThen(([row]): Result<string, LinkError> => {
          const stored = row === undefined ? undefined : targetOf(row);

          if (stored !== undefined && hashedText(stored) === hashedText(target)) {
            return ok(code);
          }

          this.log.error({ code }, "short code already holds a different target");

          return err({
            kind: "code_collision",
            message: `short code ${code} already holds a different query`,
          });
        });
      });
    });
  }

  /** Returns the target stored under `code`. A stored spec goes back through `parseSpec`. */
  resolve(code: string): ResultAsync<ShortLinkTarget, ResolveError> {
    return inSpanAsync("links.resolve", (span) => {
      span.setAttribute(ATTR_AIRWAY_LINK_CODE, code);

      return this.attempt(
        this.db.select().from(shortLinks).where(eq(shortLinks.code, code)),
      ).andThen(([row]): Result<ShortLinkTarget, ResolveError> => {
        const target = row === undefined ? undefined : targetOf(row);
        if (target === undefined) {
          return err({ kind: "not_found" });
        }

        span.setAttribute(ATTR_AIRWAY_LINK_KIND, target.kind);

        return ok(target);
      });
    });
  }

  private shortLink(code: string): string {
    return new URL(`/s/${code}`, this.publicUrl).href;
  }

  /**
   * Returns a builder query's links as absolute URLs. `link` opens the explorer with the spec in
   * the URL, and is null when that URL would be too long.
   */
  forSpec(spec: QuerySpec, code: string): RunLinks {
    return {
      link: toExploreUrl(spec)
        .map((path): string | null => new URL(path, this.publicUrl).href)
        .unwrapOr(null),
      shortLink: this.shortLink(code),
    };
  }

  /** Returns a SQL statement's short link as an absolute URL. SQL has no explorer link. */
  forSql(code: string): Pick<RunLinks, "shortLink"> {
    return { shortLink: this.shortLink(code) };
  }
}
