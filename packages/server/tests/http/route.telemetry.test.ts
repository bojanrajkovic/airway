import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { getRequestListener } from "@hono/node-server";
import { context, SpanKind } from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserTelemetry } from "../../src/config.ts";
import { createInstrumentations } from "../../src/instrument.ts";
import { alwaysReady, testApp, testCore, testDb } from "../support/core.ts";

const { spans } = inMemoryTelemetry({ instrumentations: await createInstrumentations() });

const servers: http.Server[] = [];
let webRoot = "";

/** Serves `createApp` on a free port and resolves to the server's origin. */
async function serve(
  root: string | undefined,
  browserTelemetry: BrowserTelemetry = { kind: "off", reason: "no_endpoint" },
): Promise<string> {
  const core = testCore({ config: { ...testCore().config, browserTelemetry } });
  const app = testApp(core, testDb(), { webRoot: root, checkReadiness: alwaysReady });
  const listener = getRequestListener(app.fetch);
  const server = http.createServer((request, response) => void listener(request, response));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the test server isn't listening on a TCP port");
  }

  return `http://127.0.0.1:${String(address.port)}`;
}

let withWeb = "";
let apiOnly = "";
let withBrowserTelemetry = "";

// Runs after the helper's beforeAll starts the SDK.
beforeAll(async () => {
  // Like the preload, require node:http after the SDK starts so the instrumentation patches it.
  createRequire(import.meta.url)("node:http");
  webRoot = await mkdtemp(path.join(tmpdir(), "airway-web-"));
  await mkdir(path.join(webRoot, "assets"));
  await writeFile(
    path.join(webRoot, "index.html"),
    "<!doctype html><head><title>airway</title></head>",
  );
  await writeFile(path.join(webRoot, "assets", "app-abc123.js"), "export {};");

  withWeb = await serve(webRoot);
  apiOnly = await serve(undefined);
  // Port 1 is closed, so the server can't forward telemetry and responds with 502.
  withBrowserTelemetry = await serve(webRoot, {
    kind: "on",
    target: { endpoint: new URL("http://127.0.0.1:1"), headers: {} },
  });
});
afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  await rm(webRoot, { recursive: true, force: true });
});
beforeEach(() => {
  spans.reset();
});

/** Waits for a server span, which can end after the client reads the body. */
const finishedServerSpan = async (): Promise<ReadableSpan> =>
  await vi.waitFor(() => {
    const span = spans.getFinishedSpans().find(({ kind }) => kind === SpanKind.SERVER);
    if (span === undefined) {
      throw new Error("the server span hasn't ended");
    }

    return span;
  });

/**
 * Fetches `url` without tracing the request. Otherwise the instrumentation in this process would add
 * a client span and replace the request's `traceparent`.
 */
const fetchUntraced = async (url: string, init?: RequestInit): Promise<Response> =>
  await context.with(suppressTracing(context.active()), async () => await fetch(url, init));

/** Fetches `url` and waits for its server span. */
async function serverSpan(url: string, init?: RequestInit): Promise<ReadableSpan> {
  await (await fetchUntraced(url, init)).arrayBuffer();

  return await finishedServerSpan();
}

describe("inbound HTTP spans", () => {
  it.each([
    ["/assets/app-abc123.js", "/assets/*"],
    ["/assets/missing.js", "/assets/*"],
    ["/trpc/app.status", "/trpc/*"],
    ["/mcp", "/mcp"],
    ["/explore", "/*"],
  ])("name GET %s after the route %s", async (url, route) => {
    const span = await serverSpan(`${withWeb}${url}`);

    expect(span.name).toBe(`GET ${route}`);
    expect(span.attributes["http.route"]).toBe(route);
  });

  it("leave http.route unset for a request that matches no route", async () => {
    const span = await serverSpan(`${apiOnly}/explore`);

    expect(span.attributes["http.response.status_code"]).toBe(404);
    expect(span.name).toBe("GET");
    expect(span.attributes["http.route"]).toBeUndefined();
  });
});

const BROWSER_TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
const headers = { traceparent: `00-${BROWSER_TRACE}-00f067aa0ba902b7-01` };

describe("an inbound traceparent", () => {
  it.each(["/trpc/app.status", "/recordings/2030-01-07"])(
    "sets the trace of a request to %s",
    async (path) => {
      const span = await serverSpan(`${withWeb}${path}`, { headers });

      expect(span.spanContext().traceId).toBe(BROWSER_TRACE);
    },
  );

  it.each(["/mcp", "/explore"])("is ignored on %s", async (path) => {
    const span = await serverSpan(`${withWeb}${path}`, { headers });

    expect(span.spanContext().traceId).not.toBe(BROWSER_TRACE);
    expect(span.parentSpanContext).toBeUndefined();
  });
});

describe("browser telemetry", () => {
  it("adds the page request's trace context to the page", async () => {
    const html = await (await fetchUntraced(`${withBrowserTelemetry}/explore`)).text();
    const { traceId, spanId } = (await finishedServerSpan()).spanContext();

    expect(html).toContain(
      `<meta name="traceparent" content="00-${traceId}-${spanId}-01" /></head>`,
    );
  });

  it("leaves the page unchanged when browser telemetry is off", async () => {
    expect(await (await fetchUntraced(`${withWeb}/explore`)).text()).not.toContain("traceparent");
  });

  it("skips tracing for a request to /v1/traces", async () => {
    const response = await fetchUntraced(`${withBrowserTelemetry}/v1/traces`, {
      method: "POST",
      body: "{}",
    });
    await response.arrayBuffer();
    // Waits for a second request's span, so that a span for the first request would already exist.
    await serverSpan(`${withWeb}/mcp`);

    expect(response.status).toBe(502);
    expect(spans.getFinishedSpans().map(({ name }) => name)).not.toContain("POST /v1/*");
    expect(spans.getFinishedSpans().filter(({ kind }) => kind === SpanKind.CLIENT)).toEqual([]);
  });
});
