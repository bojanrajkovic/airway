import type { RunLinks } from "@airway/contract/api/procedures";
import type { SqlResult } from "@airway/contract/api/sql";
import type { AppStatus } from "@airway/contract/api/status";
import { ShortLinkKind } from "@airway/contract/notes/values";
import { RuleSet } from "@airway/contract/profile";
import { transformer } from "@airway/contract/transformer";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { createApi } from "../../src/api/trpc.ts";
import { buildSqlRunOptions } from "../../src/explore/queries.ts";
import { createAppRouter } from "../../src/router.tsx";
import "../../src/styles/base.css";

const STATUS: AppStatus = {
  displayName: "Robin",
  age: { years: 9, months: 2 },
  ruleSet: RuleSet.Pediatric,
  deviceModel: "AirSense 10",
  timeZone: "America/New_York",
  nights: {
    first: Temporal.PlainDate.from("2026-11-01"),
    last: Temporal.PlainDate.from("2026-11-30"),
  },
  derivedVersion: 1,
};

// Two statements and their short codes. Every value is synthetic.
const AHI = { code: "abcdefghjk", text: "select night, ahi from nights" };
const LEAK = { code: "mnpqrstvwx", text: "select night, leak_p95 from nights" };
const BROKEN = "select broken from nights";

/** Returns a `sql.run` result with three nights of `column` values and the short link for `code`. */
function runOf(column: string, code: string): SqlResult & Pick<RunLinks, "shortLink"> {
  return {
    columns: [
      { name: "night", kind: "date" },
      { name: column, kind: "number" },
    ],
    rows: [1.2, 2.5, 1.8].map((value, index) => [
      Temporal.PlainDate.from("2026-11-01").add({ days: index }),
      value,
    ]),
    truncated: false,
    shortLink: `https://airway.example/s/${code}`,
  };
}

const SQL_ERROR = {
  error: transformer.serialize({
    message: 'column "broken" does not exist',
    code: -32_600,
    data: { code: "BAD_REQUEST", httpStatus: 400 },
  }),
};

const urlOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : input.toString();

/** Returns the body of a tRPC response that contains `data`. */
const ok = (data: unknown): unknown => ({ result: { data: transformer.serialize(data) } });

/**
 * Returns a `fetch` that acts as the server:
 *
 * - `sql.run` returns a result for `AHI` and `LEAK`, and a SQL error for `BROKEN`. It responds to
 *   a `LEAK` run after `hold` resolves.
 * - `links.resolve` returns the statement for each short code.
 * - Every other procedure returns an empty history.
 */
function server(
  hold: Promise<undefined> = Promise.resolve(undefined),
): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(urlOf(input), location.href);

    if (url.pathname.endsWith("/sql.run")) {
      const body = typeof init?.body === "string" ? init.body : "";

      if (body.includes("broken")) {
        return await Promise.resolve(Response.json(SQL_ERROR, { status: 400 }));
      }

      if (!body.includes("leak_p95")) {
        return await Promise.resolve(Response.json(ok(runOf("ahi", AHI.code))));
      }

      await hold;

      return Response.json(ok(runOf("leak_p95", LEAK.code)));
    }

    const paths = url.pathname.replace("/trpc/", "").split(",");
    const bodies = paths.map((path) => {
      if (path !== "links.resolve") {
        return ok({ entries: [], before: null });
      }

      const { text } = url.searchParams.get("input")?.includes(LEAK.code) === true ? LEAK : AHI;

      return ok({ kind: ShortLinkKind.Sql, text });
    });

    return await Promise.resolve(Response.json(bodies));
  });
}

const sqlRuns = (fetch: ReturnType<typeof server>): number =>
  fetch.mock.calls.filter(([input]) => urlOf(input).includes("sql.run")).length;

/** Renders the app at `path` at 1280 px, with `app.status` already in the cache. */
async function renderAt(path: string, fetch: typeof globalThis.fetch) {
  await page.viewport(1280, 800);
  const api = createApi(fetch);
  api.queryClient.setQueryData(api.trpc.app.status.queryKey(), STATUS);
  const router = createAppRouter({
    context: { api },
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  return { screen: await render(<RouterProvider router={router} />), router, api };
}

it("opens a short link to a SQL statement, runs it once, and shows its chart and table", async () => {
  const fetch = server();
  const { screen, router } = await renderAt(`/s/${AHI.code}`, fetch);

  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();
  await expect.element(screen.getByRole("gridcell", { name: "2.5" })).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "SQL statement" }))
    .toHaveValue(AHI.text);
  await expect.element(screen.getByRole("button", { name: "Copy short link" })).toBeEnabled();
  expect(router.state.location.pathname).toBe(`/s/${AHI.code}`);
  expect(sqlRuns(fetch)).toBe(1);
});

it("runs an edited statement once and opens the short link that sql.run returns", async () => {
  const fetch = server();
  const { screen, router } = await renderAt(`/s/${AHI.code}`, fetch);
  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();

  await screen.getByRole("textbox", { name: "SQL statement" }).fill(LEAK.text);
  await expect.element(screen.getByText("Edited, not run yet")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy short link" })).toBeDisabled();
  await screen.getByRole("button", { name: "Run" }).click();

  await expect.element(screen.getByRole("heading", { name: "leak_p95" })).toBeVisible();
  expect(router.state.location.pathname).toBe(`/s/${LEAK.code}`);
  expect(sqlRuns(fetch)).toBe(2);
});

it("makes the statement read-only during a run, and stays on the page that the user opens before the run ends", async () => {
  const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
  const { screen, router, api } = await renderAt(`/s/${AHI.code}`, server(hold));
  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();

  await screen.getByRole("textbox", { name: "SQL statement" }).fill(LEAK.text);
  await screen.getByRole("button", { name: "Run" }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "SQL statement" }))
    .toHaveAttribute("readonly");

  await router.navigate({ to: "/explore" });
  release(undefined);

  await expect
    .poll(() => api.queryClient.getQueryState(buildSqlRunOptions(api, LEAK.text).queryKey)?.status)
    .toBe("success");
  expect(router.state.location.pathname).toBe("/explore");
});

it("runs the statement again when Run is pressed with an unchanged draft", async () => {
  const fetch = server();
  const { screen } = await renderAt(`/s/${AHI.code}`, fetch);
  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();

  await screen.getByRole("button", { name: "Run" }).click();

  await expect.poll(() => sqlRuns(fetch)).toBe(2);
  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();
});

it("keeps the result and shows the error above it when running the statement again fails", async () => {
  const respond = server();
  let runs = 0;

  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (urlOf(input).includes("sql.run")) {
      runs += 1;

      if (runs === 2) {
        return Response.json(SQL_ERROR, { status: 400 });
      }
    }

    return await respond(input, init);
  };

  const { screen } = await renderAt(`/s/${AHI.code}`, fetch);
  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();

  await screen.getByRole("button", { name: "Run" }).click();

  const alert = screen.getByRole("alert");
  await expect.element(alert.getByText("Couldn’t run the statement again.")).toBeVisible();
  await expect.element(alert.getByText('column "broken" does not exist')).toBeVisible();
  await expect.element(screen.getByRole("gridcell", { name: "2.5" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy short link" })).toBeEnabled();

  await screen.getByRole("button", { name: "Try again" }).click();

  await expect.element(alert).not.toBeInTheDocument();
  expect(runs).toBe(3);
});

it("shows the server's error beside Run when an edited statement fails, and keeps the draft", async () => {
  const fetch = server();
  const { screen, router } = await renderAt(`/s/${AHI.code}`, fetch);
  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();

  await screen.getByRole("textbox", { name: "SQL statement" }).fill(BROKEN);
  await screen.getByRole("button", { name: "Run" }).click();

  await expect.element(screen.getByText('column "broken" does not exist')).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "SQL statement" })).toHaveValue(BROKEN);
  expect(router.state.location.pathname).toBe(`/s/${AHI.code}`);
});

it("disables Run on /explore/sql until the statement has text, and runs it on Shift+Enter", async () => {
  const fetch = server();
  const { screen, router } = await renderAt("/explore/sql", fetch);
  const run = screen.getByRole("button", { name: "Run" });

  await expect.element(run).toBeDisabled();
  await expect.element(screen.getByRole("heading", { name: "No results yet" })).toBeVisible();
  await expect.element(screen.getByRole("complementary", { name: "History" })).toBeVisible();

  await screen.getByRole("textbox", { name: "SQL statement" }).fill(AHI.text);
  await expect.element(run).toBeEnabled();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");

  await expect.element(screen.getByRole("heading", { name: "ahi" })).toBeVisible();
  expect(router.state.location.pathname).toBe(`/s/${AHI.code}`);
  expect(sqlRuns(fetch)).toBe(1);
});
