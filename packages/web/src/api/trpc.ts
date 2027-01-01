import { transformer } from "@airway/contract/transformer";
import type { AppRouter } from "@airway/server/trpc";
import { QueryClient } from "@tanstack/react-query";
import {
  createTRPCClient,
  httpBatchLink,
  httpLink,
  routerType,
  splitLink,
  type TRPCClient,
} from "@trpc/client";
import { createTRPCOptionsProxy, type TRPCOptionsProxy } from "@trpc/tanstack-react-query";
import { getHttpStatus } from "./errors.ts";
import { fetchInPage } from "../telemetry.ts";
import { signInFetch } from "./fetch.ts";

const MAX_RETRIES = 3;

/**
 * Returns true when a failed query should run again. A 4xx response means the server rejected the
 * request, and repeating it gets the same response, so the function returns false. For any other
 * failure it returns true until `failureCount` reaches three.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  const status = getHttpStatus(error);
  const refused = status !== undefined && status >= 400 && status < 500;

  return !refused && failureCount < MAX_RETRIES;
}

/**
 * Resolves to the query cache, the typed procedures, the raw client, and the `fetch` that the
 * client sends requests through. `trpc.app.status.queryOptions()` returns the options for
 * `useQuery` or `queryClient.query`. `client` calls a procedure directly, such as the `query.run`
 * mutation that the explorer runs through `useQuery`. Code that requests a route outside tRPC,
 * such as `/recordings`, calls `fetch`.
 */
export type Api = {
  queryClient: QueryClient;
  trpc: TRPCOptionsProxy<AppRouter>;
  client: TRPCClient<AppRouter>;
  fetch: typeof globalThis.fetch;
};

/**
 * Creates the API client. It sends each request to `/trpc` through `fetch` and batches the calls
 * that start together. It sends each `query.run` and `sql.run` call in a request of its own, so
 * that a slow query doesn't delay the other calls. Tests pass their own `fetch`.
 */
export function createApi(fetch: typeof globalThis.fetch): Api {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: shouldRetry } } });
  const options = {
    url: "/trpc",
    transformer,
    // tRPC passes `signal: undefined` for a call without a signal, and `fetch`'s type allows only null.
    fetch: async (input, init) => await fetch(input, { ...init, signal: init?.signal ?? null }),
    // The proxy redirects a request that accepts HTML to its sign-in page, and responds with
    // 401 to a request that accepts only JSON.
    headers: { accept: "application/json" },
  } satisfies Parameters<typeof httpLink<AppRouter>>[0];
  const client = createTRPCClient({
    router: routerType<AppRouter>(),
    links: [
      splitLink({
        condition: (op) => op.path === "query.run" || op.path === "sql.run",
        true: httpLink(options),
        false: httpBatchLink(options),
      }),
    ],
  });

  return {
    queryClient,
    trpc: createTRPCOptionsProxy<AppRouter>({ client, queryClient }),
    client,
    fetch,
  };
}

/** Creates the API client for the page, with the browser's `fetch`, reload, and session storage. */
export function createBrowserApi(): Api {
  return createApi(
    signInFetch({
      fetch: fetchInPage,
      reload: () => {
        globalThis.location.reload();
      },
      storage: globalThis.sessionStorage,
    }),
  );
}
