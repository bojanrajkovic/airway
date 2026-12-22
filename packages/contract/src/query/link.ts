import { canonicalJson } from "./canonical.ts";
import { parseSpec, type QuerySpec, type SpecIssue, type SpecParsed } from "./spec.ts";

/**
 * The maximum length of an explorer link, in characters of path and query string. Node rejects a
 * request whose headers exceed 16 KB. Cookies and the identity proxy's headers also count toward
 * that 16 KB, so the limit is well below it.
 */
export const LINK_LIMIT = 4000;

export type LinkBuilt = { kind: "built"; url: string };

/** Reports that a query's explorer link is longer than `LINK_LIMIT`. */
export type LinkTooLong = { kind: "too_long" };

/**
 * Builds the explorer link for a query, which is `/explore?q=` followed by the query's canonical
 * JSON, percent-encoded. Returns `too_long` when the link is longer than `LINK_LIMIT`, and the
 * caller then shares the short link.
 */
export function toExploreUrl(spec: QuerySpec): LinkBuilt | LinkTooLong {
  const url = `/explore?q=${encodeURIComponent(canonicalJson(spec))}`;

  return url.length > LINK_LIMIT ? { kind: "too_long" } : { kind: "built", url };
}

/**
 * Describes why `parseExploreQuery` couldn't read a link's `q`. `raw` is the `q` text from the
 * link, which the error view shows.
 */
export type BadExploreQuery = { kind: "unreadable"; raw: string; issues: SpecIssue[] };

/**
 * Reads an explorer link's `q`, already percent-decoded, as a spec. Returns `unreadable` when the
 * text isn't JSON or isn't a valid spec.
 */
export function parseExploreQuery(q: string): SpecParsed | BadExploreQuery {
  let input: unknown;

  try {
    input = JSON.parse(q);
  } catch {
    return {
      kind: "unreadable",
      raw: q,
      issues: [{ path: "", message: "the query isn't JSON" }],
    };
  }

  const parsed = parseSpec(input);

  return parsed.kind === "parsed" ? parsed : { kind: "unreadable", raw: q, issues: parsed.issues };
}
