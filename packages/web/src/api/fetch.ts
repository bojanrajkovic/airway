// sessionStorage keeps the flag across the reload and drops it when the tab closes.
const RELOADED = "airway.reloaded-for-sign-in";

/** Resolves to the browser APIs that `signInFetch` calls. Tests pass their own. */
export type SignInDeps = {
  fetch: typeof globalThis.fetch;
  reload: () => void;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

/**
 * Returns true when a response with `status` should reload the page. A 401 means the sign-in
 * session ended. `reloaded` is true when the page already reloaded after a 401 and received
 * another 401.
 */
export function shouldReload(status: number, reloaded: boolean): boolean {
  return status === 401 && !reloaded;
}

/**
 * Returns a `fetch` that reloads the page on the first 401. The identity-aware proxy redirects a
 * page load to its sign-in page, so the reload signs the person in again. When the reloaded page
 * receives another 401, the returned `fetch` passes that response to the caller, which shows a
 * failure. It clears the flag on any other response, so a later 401 reloads the page again.
 */
export function signInFetch({ fetch, reload, storage }: SignInDeps): typeof globalThis.fetch {
  // Requests that were already running when the reload started also end in a 401.
  let reloading = false;

  return async (input, init) => {
    const response = await fetch(input, init);

    if (response.status !== 401) {
      storage.removeItem(RELOADED);

      return response;
    }

    if (!reloading) {
      if (!shouldReload(response.status, storage.getItem(RELOADED) !== null)) {
        return response;
      }

      reloading = true;
      storage.setItem(RELOADED, "1");
      reload();
    }

    // The page is unloading. The request never settles, so the page keeps its current view.
    return await new Promise<Response>(() => undefined);
  };
}
