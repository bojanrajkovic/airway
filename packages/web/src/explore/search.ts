import { parseExploreQuery, type BadExploreQuery } from "@airway/contract/query/link";
import type { QuerySpec } from "@airway/contract/query/spec";
import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router";

/**
 * Parses a URL's search string as the router's default parser does, except that it returns `q` as
 * the raw text from the URL. The default parser would turn a JSON `q` into an object.
 */
export function parseSearch(search: string): Record<string, unknown> {
  const q = new URLSearchParams(search).get("q");
  const parsed: Record<string, unknown> = defaultParseSearch(search);

  return q === null ? parsed : { ...parsed, q };
}

/**
 * Writes search params as the router's default writer does, except that a text `q` comes first,
 * percent-encoded as `toExploreUrl` writes it. The default writer would quote JSON text again.
 */
export function stringifySearch(search: Record<string, unknown>): string {
  const { q, ...rest } = search;

  if (typeof q !== "string") {
    return defaultStringifySearch(search);
  }

  const others = defaultStringifySearch(rest);

  return `?q=${encodeURIComponent(q)}${others === "" ? "" : `&${others.slice(1)}`}`;
}

/**
 * Resolves to what the explorer finds in `?q=`: no query, a valid spec, or unreadable text plus the
 * issues that `parseExploreQuery` found.
 */
export type ExploreQuery =
  | { kind: "new" }
  | { kind: "spec"; spec: QuerySpec }
  | ({ kind: "unreadable" } & BadExploreQuery);

/** Reads the explorer's `q`, which the router has already percent-decoded. */
export function readExploreQuery(q: string | undefined): ExploreQuery {
  if (q === undefined) {
    return { kind: "new" };
  }

  return parseExploreQuery(q).match<ExploreQuery>(
    (spec) => ({ kind: "spec", spec }),
    (bad) => ({ kind: "unreadable", ...bad }),
  );
}
