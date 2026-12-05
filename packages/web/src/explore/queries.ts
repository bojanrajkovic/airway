import type { QueryResult } from "@airway/contract/api/query";
import type { RunLinks } from "@airway/contract/api/procedures";
import { canonicalJson } from "@airway/contract/query/canonical";
import type { QuerySpec } from "@airway/contract/query/spec";
import { queryOptions, type UseQueryOptions } from "@tanstack/react-query";
import { httpStatus } from "../api/errors.ts";
import type { Api } from "../api/trpc.ts";

/** Resolves to what `query.run` returns: the result and its links. */
export type RunResult = QueryResult & RunLinks;

/** Resolves to a cache key: the procedure and the spec's canonical JSON. */
type SpecKey = readonly [procedure: string, canonical: string];

// Each `query.run` call records a history row, so these options turn off refetching and retries.
const ONCE = {
  staleTime: Infinity,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: false,
} as const;

/**
 * Returns the options that run `spec` through `query.run`. The key is the spec's canonical JSON,
 * so two links to the same query share one result. The query function passes TanStack Query's
 * abort signal to `query.run`, so unmounting the page aborts a run in progress.
 */
export function runOptions(
  api: Api,
  spec: QuerySpec,
): UseQueryOptions<RunResult, Error, RunResult, SpecKey> {
  return queryOptions<RunResult, Error, RunResult, SpecKey>({
    queryKey: ["query.run", canonicalJson(spec)],
    queryFn: async ({ signal }) => await api.client.query.run.mutate(spec, { signal }),
    ...ONCE,
  });
}

/**
 * Returns the spec for the "All groups" row: `spec` without its breakdowns, havings, orders, and
 * step. The server returns one group, whose totals cover every row that `spec` matches.
 */
export function allGroupsSpec(spec: QuerySpec): QuerySpec {
  const total = { ...spec, breakdowns: [], havings: [], orders: [] };
  delete total.granularity;

  return total;
}

/**
 * Returns the options that load the "All groups" row through `query.tile`. They're disabled for a
 * query without breakdowns, whose one group is already the total.
 */
export function allGroupsOptions(
  api: Api,
  spec: QuerySpec,
): UseQueryOptions<QueryResult, Error, QueryResult, SpecKey> {
  const total = allGroupsSpec(spec);

  return queryOptions<QueryResult, Error, QueryResult, SpecKey>({
    queryKey: ["query.tile", canonicalJson(total)],
    queryFn: async ({ signal }) => await api.client.query.tile.query(total, { signal }),
    enabled: spec.breakdowns.length > 0,
    ...ONCE,
  });
}

/**
 * Returns "Your account can’t run queries." for a 403, and the error's message for any other
 * failed request.
 */
export function errorText(error: unknown): string {
  if (httpStatus(error) === 403) {
    return "Your account can’t run queries.";
  }

  return error instanceof Error ? error.message : String(error);
}
