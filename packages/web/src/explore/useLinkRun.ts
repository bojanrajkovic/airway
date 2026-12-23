import type { RunLinks } from "@airway/contract/api/procedures";
import { useMutation, type UseQueryOptions } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import type { Api } from "../api/trpc.ts";
import { formatErrorText, type RunKey } from "./queries.ts";
import type { RunStatus } from "./RunActions.tsx";

/**
 * Resolves to a run that opens its short link: the function that starts the run, the run's status
 * for `RunActions`, and the function that clears a failed run's error. The status is `running`
 * from the start of the run until the linked page opens.
 */
type LinkRun<Draft> = {
  run: (draft: Draft) => void;
  status: RunStatus;
  clearError: () => void;
};

/** Returns the code of a short link, such as `k3m9x2pq7a` for `https://host/s/k3m9x2pq7a`. */
const getLinkCode = (shortLink: string): string =>
  new URL(shortLink).pathname.replace(/^\/s\//v, "");

/**
 * Returns a run for a draft that has no link until the server stores the draft: a SQL statement,
 * or a builder query over the link limit. `run(draft)` calls the server through `optionsOf`, which
 * is `buildRunOptions` or `buildSqlRunOptions`, and then opens the short link that the server
 * returns. The linked page reads the result from the cache, so the draft runs once.
 *
 * A run that ends after the page unmounts stores its result and doesn't open the link.
 */
export function useLinkRun<Draft, Result extends Pick<RunLinks, "shortLink">>(
  optionsOf: (api: Api, draft: Draft) => UseQueryOptions<Result, Error, Result, RunKey>,
): LinkRun<Draft> {
  const { api } = useRouteContext({ from: "__root__" });
  const navigate = useNavigate();
  const mutation = useMutation(
    { mutationFn: async (draft: Draft) => await api.queryClient.query(optionsOf(api, draft)) },
    api.queryClient,
  );

  return {
    run: (draft) => {
      // Removes the result that an earlier run cached, so the mutation calls the server again.
      api.queryClient.removeQueries({ queryKey: optionsOf(api, draft).queryKey, exact: true });
      // TanStack Query calls an `onSuccess` passed to `mutate` only while the page is mounted. An
      // `onSuccess` in the mutation's options would also run after the user leaves the page.
      mutation.mutate(draft, {
        onSuccess: ({ shortLink }) => {
          void navigate({ to: "/s/$code", params: { code: getLinkCode(shortLink) } });
        },
      });
    },
    // After the run succeeds, the page stays mounted while the router loads the linked page. The
    // status stays `running` until the linked page opens, so pressing Run again can't start a
    // second run.
    status:
      mutation.isPending || mutation.isSuccess
        ? { kind: "running" }
        : mutation.isError
          ? { kind: "failed", message: formatErrorText(mutation.error) }
          : { kind: "idle" },
    clearError: () => {
      // Resetting a run in progress would drop its `onSuccess`, and the link would never open.
      if (mutation.isError) {
        mutation.reset();
      }
    },
  };
}
