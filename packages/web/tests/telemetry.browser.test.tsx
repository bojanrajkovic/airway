import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { fetchInPage, startTelemetry, tracePages } from "../src/telemetry.ts";
import { startSdk } from "../src/telemetry-sdk.ts";

vi.mock("../src/telemetry-sdk.ts", { spy: true });

type Attribute = { key: string; value: { stringValue?: string } };
type Span = { name: string; traceId: string; spanId: string; parentSpanId?: string };
type ExportedSpan = Span & { attributes: Attribute[] };

const PAGE_TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

let exported: { path: string; body: string }[] = [];
let traceparents: string[] = [];

// Stands in for airway's server. The SDK wraps this `fetch` when it starts.
const server: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname } = new URL(request.url);

  if (pathname.startsWith("/v1/")) {
    exported.push({ path: pathname, body: await request.text() });
  } else {
    traceparents.push(request.headers.get("traceparent") ?? "");
  }

  return Response.json({});
};

/** Returns every span that the browser has exported. */
function getSpans(): ExportedSpan[] {
  // The SDK exports its queued telemetry when the page is hidden.
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  visibility.mockRestore();

  return exported
    .filter(({ path }) => path === "/v1/traces")
    .flatMap(({ body }) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- OTLP's JSON format
      const { resourceSpans } = JSON.parse(body) as {
        resourceSpans: { scopeSpans: { spans: ExportedSpan[] }[] }[];
      };

      return resourceSpans.flatMap(({ scopeSpans }) => scopeSpans.flatMap(({ spans }) => spans));
    });
}

/** Waits until the names of the exported page spans equal `names`, and returns the spans. */
async function waitForPages(...names: string[]): Promise<ExportedSpan[]> {
  return await vi.waitFor(() => {
    const pages = getSpans().filter(({ name }) => name.startsWith("page"));
    expect(pages.map(({ name }) => name)).toEqual(names);

    return pages;
  });
}

function addTag(): void {
  const tag = document.createElement("meta");
  tag.name = "traceparent";
  tag.content = `00-${PAGE_TRACE}-00f067aa0ba902b7-01`;
  document.head.append(tag);
}

function removeTag(): void {
  document.querySelector('meta[name="traceparent"]')?.remove();
}

/** Renders a router in which each page's loader sends one API call. */
async function renderRoutes(path: string) {
  const load = async (): Promise<void> => {
    await fetchInPage("/trpc/notes.list?input=private");
  };

  const root = createRootRoute({ component: Outlet });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/old",
        beforeLoad: () => {
          redirect({ to: "/night/$night", params: { night: "1" }, throw: true });
        },
      }),
      createRoute({ getParentRoute: () => root, path: "/night/$night", loader: load }),
      createRoute({ getParentRoute: () => root, path: "/notes", loader: load }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  tracePages(router);

  await render(<RouterProvider router={router} />);
  await vi.waitFor(() => {
    expect(router.state.status).toBe("idle");
  });

  return router;
}

beforeEach(() => {
  exported = [];
  traceparents = [];
});

it("doesn't start the SDK when the page has no traceparent tag", async () => {
  vi.mocked(startSdk).mockClear();

  await startTelemetry();

  expect(startSdk).not.toHaveBeenCalled();
});

describe("with a traceparent tag", () => {
  beforeAll(async () => {
    // `fetch` stays wrapped until the page closes, so these tests start the SDK only once.
    globalThis.fetch = server;
    addTag();
    await startTelemetry();
    removeTag();
  });

  afterEach(() => {
    getSpans();
  });

  it("makes API calls children of their page's span, and starts a new trace for the next page", async () => {
    const router = await renderRoutes("/night/1");
    await router.navigate({ to: "/notes" });
    const [night, notes] = await waitForPages("page /night/$night", "page /notes");
    // A request's span ends a moment after its response.
    const calls = await vi.waitFor(() => {
      const found = getSpans().filter(({ attributes }) =>
        attributes.some(({ value }) => value.stringValue?.includes("/trpc/") === true),
      );
      expect(found).toHaveLength(2);

      return found;
    });

    expect(calls.map(({ parentSpanId }) => parentSpanId)).toEqual([night?.spanId, notes?.spanId]);
    expect(traceparents).toEqual(calls.map(({ traceId, spanId }) => `00-${traceId}-${spanId}-01`));
    expect(notes?.traceId).not.toBe(night?.traceId);
    expect(notes?.parentSpanId ?? "").toBe("");
  });

  it("records one span for a page that opens through a redirect", async () => {
    await renderRoutes("/old");

    await waitForPages("page /night/$night");
  });

  it("continues the page's trace after a navigation within the same route", async () => {
    const router = await renderRoutes("/night/1");
    await router.navigate({ to: "/night/$night", params: { night: "2" } });
    const [night] = await waitForPages("page /night/$night");

    expect(traceparents.map((header) => header.split("-")[1])).toEqual([
      night?.traceId,
      night?.traceId,
    ]);
  });

  it("removes query strings from every span and log", async () => {
    await renderRoutes("/notes");
    history.pushState({}, "", `${location.pathname}?q=private`);
    window.dispatchEvent(
      new ErrorEvent("error", { message: "failed to load https://airway.test/a?q=private" }),
    );
    await waitForPages("page /notes");
    await vi.waitFor(() => {
      expect(exported.some(({ path }) => path === "/v1/logs")).toBe(true);
    });

    const sent = exported.map(({ body }) => body).join("\n");
    expect(sent).not.toContain("private");
    expect(sent).toContain('"url.path"');
  });
});
