import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { getRequestListener } from "@hono/node-server";
import { SpanKind } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/http/app.ts";
import { instrumentations } from "../../src/instrument.ts";
import { alwaysReady, testContext } from "../support/context.ts";

const { spans } = inMemoryTelemetry({ instrumentations: await instrumentations() });

const servers: http.Server[] = [];
let webRoot = "";

/** Serves `createApp` on a free port and resolves to the server's origin. */
async function serve(root: string | undefined): Promise<string> {
  const app = createApp(testContext(), { webRoot: root, readiness: alwaysReady });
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

// Runs after the helper's beforeAll starts the SDK.
beforeAll(async () => {
  // Like the preload, require node:http after the SDK starts so the instrumentation patches it.
  createRequire(import.meta.url)("node:http");
  webRoot = await mkdtemp(path.join(tmpdir(), "airway-web-"));
  await mkdir(path.join(webRoot, "assets"));
  await writeFile(path.join(webRoot, "index.html"), "<!doctype html><title>airway</title>");
  await writeFile(path.join(webRoot, "assets", "app-abc123.js"), "export {};");

  withWeb = await serve(webRoot);
  apiOnly = await serve(undefined);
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

/** Fetches `url` and waits for its server span, which can end after the client reads the body. */
async function serverSpan(url: string): Promise<ReadableSpan> {
  await (await fetch(url)).arrayBuffer();

  return await vi.waitFor(() => {
    const span = spans.getFinishedSpans().find(({ kind }) => kind === SpanKind.SERVER);
    if (span === undefined) {
      throw new Error("the server span hasn't ended");
    }

    return span;
  });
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
