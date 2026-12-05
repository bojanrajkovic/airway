import { expect, it, vi } from "vitest";
import { signInFetch } from "../../src/api/fetch.ts";

type Setup = {
  /** Returns the `fetch` of a newly loaded page in the same tab, which shares the session storage. */
  loadPage: () => typeof globalThis.fetch;
  reload: () => void;
};

/** Returns pages whose inner `fetch` responds with each of `statuses` in turn. */
function setup(...statuses: number[]): Setup {
  const stored = new Map<string, string>();
  const reload = vi.fn<() => void>();
  const inner = vi.fn<typeof globalThis.fetch>();
  for (const status of statuses) {
    inner.mockResolvedValueOnce(new Response(null, { status }));
  }

  const loadPage = (): typeof globalThis.fetch =>
    signInFetch({
      fetch: inner,
      reload,
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => void stored.set(key, value),
        removeItem: (key) => void stored.delete(key),
      },
    });

  return { loadPage, reload };
}

it("reloads the page on a 401 and leaves the request pending", async () => {
  const { loadPage, reload } = setup(401);
  const settled = vi.fn<() => void>();

  void loadPage()("/trpc/app.status").then(settled, settled);
  await vi.waitFor(() => {
    expect(reload).toHaveBeenCalledOnce();
  });

  expect(settled).not.toHaveBeenCalled();
});

it("reloads once and leaves both requests pending when two requests get a 401 together", async () => {
  const { loadPage, reload } = setup(401, 401);
  const fetch = loadPage();
  const settled = vi.fn<() => void>();

  void fetch("/trpc/app.status").then(settled, settled);
  void fetch("/trpc/notes.list").then(settled, settled);
  await vi.waitFor(() => {
    expect(reload).toHaveBeenCalledOnce();
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

  expect(reload).toHaveBeenCalledOnce();
  expect(settled).not.toHaveBeenCalled();
});

it("returns a 401 to the reloaded page without reloading again", async () => {
  const { loadPage, reload } = setup(401, 401);

  void loadPage()("/trpc/app.status");
  await vi.waitFor(() => {
    expect(reload).toHaveBeenCalledOnce();
  });
  const response = await loadPage()("/trpc/app.status");

  expect(response.status).toBe(401);
  expect(reload).toHaveBeenCalledOnce();
});

it("reloads again for a 401 that follows a successful response", async () => {
  const { loadPage, reload } = setup(401, 200, 401);

  void loadPage()("/trpc/app.status");
  await vi.waitFor(() => {
    expect(reload).toHaveBeenCalledOnce();
  });
  const fetch = loadPage();
  await fetch("/trpc/app.status");
  void fetch("/trpc/app.status");

  await vi.waitFor(() => {
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

it("returns a 403 without reloading", async () => {
  const { loadPage, reload } = setup(403);

  expect((await loadPage()("/trpc/app.status")).status).toBe(403);
  expect(reload).not.toHaveBeenCalled();
});
