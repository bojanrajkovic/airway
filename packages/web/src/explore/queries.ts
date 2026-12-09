import type { QueryResult } from "@airway/contract/api/query";
import type { RunLinks } from "@airway/contract/api/procedures";
import type { SqlResult } from "@airway/contract/api/sql";
import { canonicalJson } from "@airway/contract/query/canonical";
import type { QuerySpec } from "@airway/contract/query/spec";
import { infiniteQueryOptions, queryOptions, type UseQueryOptions } from "@tanstack/react-query";
import { httpStatus } from "../api/errors.ts";
import type { Api } from "../api/trpc.ts";

/** Resolves to what `query.run` returns: the result and its links. */
export type RunResult = QueryResult & RunLinks;

/**
 * Resolves to a cache key: the procedure, then the spec's canonical JSON or the SQL statement's
 * text.
 */
export type RunKey = readonly [procedure: string, input: string];

// Each `query.run` or `sql.run` call records a history row, so these options turn off refetching
// and retries. `refetchOnMount` is off because a failed run marks the cached result as
// invalidated. With `refetchOnMount` on, a component that mounts after the failure, such as
// `RowsPanel`, would run the query again.
const ONCE = {
  staleTime: Infinity,
  refetchOnMount: false,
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
): UseQueryOptions<RunResult, Error, RunResult, RunKey> {
  return queryOptions<RunResult, Error, RunResult, RunKey>({
    queryKey: ["query.run", canonicalJson(spec)],
    queryFn: async ({ signal }) => {
      const result = await api.client.query.run.mutate(spec, { signal });
      // The run added a history row, so the History tab loads its list again.
      void api.queryClient.invalidateQueries({ queryKey: api.trpc.history.list.pathKey() });

      return result;
    },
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
): UseQueryOptions<QueryResult, Error, QueryResult, RunKey> {
  const total = allGroupsSpec(spec);

  return queryOptions<QueryResult, Error, QueryResult, RunKey>({
    queryKey: ["query.tile", canonicalJson(total)],
    queryFn: async ({ signal }) => await api.client.query.tile.query(total, { signal }),
    enabled: spec.breakdowns.length > 0,
    ...ONCE,
  });
}

/**
 * Runs `spec` again and loads its "All groups" row again. The cached results stay on screen until
 * the new ones arrive. `refetchQueries` skips the row's query when it's disabled.
 */
export function rerun(api: Api, spec: QuerySpec): void {
  void api.queryClient.refetchQueries({ queryKey: runOptions(api, spec).queryKey, exact: true });
  void api.queryClient.refetchQueries({
    queryKey: allGroupsOptions(api, spec).queryKey,
    exact: true,
  });
}

/** Resolves to what `sql.run` returns: the result and the statement's short link. */
export type SqlRunResult = SqlResult & Pick<RunLinks, "shortLink">;

/**
 * Returns the options that run the SQL statement `text` through `sql.run`. The key is the trimmed
 * text, which the server stores for the short link. The query function passes TanStack Query's
 * abort signal to `sql.run`.
 */
export function sqlRunOptions(
  api: Api,
  text: string,
): UseQueryOptions<SqlRunResult, Error, SqlRunResult, RunKey> {
  const sql = text.trim();

  return queryOptions<SqlRunResult, Error, SqlRunResult, RunKey>({
    queryKey: ["sql.run", sql],
    queryFn: async ({ signal }) => {
      const result = await api.client.sql.run.mutate({ sql }, { signal });
      // The run added a history row, so `HistoryPanel` loads its list again.
      void api.queryClient.invalidateQueries({ queryKey: api.trpc.history.list.pathKey() });

      return result;
    },
    ...ONCE,
  });
}

/** Returns the code of a short link, such as `k3m9x2pq7a` for `https://host/s/k3m9x2pq7a`. */
export const linkCode = (shortLink: string): string =>
  new URL(shortLink).pathname.replace(/^\/s\//v, "");

// The History tab loads this many runs at a time.
const HISTORY_PAGE = 20;

/**
 * Returns the `useInfiniteQuery` options that load the query history through `history.list`, 20
 * runs per page. Each request after the first passes the previous page's `before` value. The
 * server returns a null `before` on the last page.
 */
// oxlint-disable-next-line typescript/explicit-function-return-type -- TanStack Query infers the options' type; writing it out would repeat its generics
export function historyOptions(api: Api) {
  return infiniteQueryOptions({
    queryKey: api.trpc.history.list.pathKey(),
    queryFn: async ({ pageParam, signal }) =>
      await api.client.history.list.query(
        pageParam === null ? { limit: HISTORY_PAGE } : { before: pageParam, limit: HISTORY_PAGE },
        { signal },
      ),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.before,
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
