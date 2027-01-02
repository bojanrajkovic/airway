import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Hono } from "hono";
import type { BrowserTelemetry, Config } from "../../src/config.ts";
import { alwaysReady, testApp, testCore, testDb } from "../support/core.ts";

type Received = { url: string | undefined; headers: http.IncomingHttpHeaders; body: string };

let received: Received[] = [];
let collectorStatus = 200;
let collectorHeaders: http.OutgoingHttpHeaders = {};

// Stands in for the OTLP collector.
const collector = http.createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const { url, headers } = request;
    received.push({ url, headers, body: Buffer.concat(chunks).toString() });
    response
      .writeHead(collectorStatus, { "Content-Type": "application/json", ...collectorHeaders })
      .end("{}");
  });
});
let origin = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => collector.listen(0, "127.0.0.1", resolve));
  const address = collector.address();
  if (address === null || typeof address === "string") {
    throw new Error("the test collector isn't listening on a TCP port");
  }

  origin = `http://127.0.0.1:${String(address.port)}`;
});
afterAll(async () => {
  collector.closeAllConnections();
  await new Promise((resolve) => collector.close(resolve));
});
beforeEach(() => {
  received = [];
  collectorStatus = 200;
  collectorHeaders = {};
});

const on = (endpoint: string, headers: Record<string, string> = {}): BrowserTelemetry => ({
  kind: "on",
  target: { endpoint: new URL(endpoint), headers },
});

const appWith = (browserTelemetry: BrowserTelemetry, auth?: Config["auth"]): Hono => {
  const { config } = testCore();

  return testApp(
    testCore({ config: { ...config, browserTelemetry, auth: auth ?? config.auth } }),
    testDb(),
    { webRoot: undefined, checkReadiness: alwaysReady },
  );
};

const post = async (
  app: Hono,
  path: string,
  {
    body = '{"resourceSpans":[]}',
    headers = {},
  }: { body?: string; headers?: Record<string, string> } = {},
): Promise<Response> =>
  await app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: "_pomerium=session", ...headers },
    body,
  });

describe("the browser telemetry routes", () => {
  it.each(["/v1/traces", "/v1/logs"])(
    "forward %s with the configured headers and without the cookie",
    async (path) => {
      const response = await post(appWith(on(origin, { "x-api-key": "secret" })), path);

      expect(response.status).toBe(200);
      expect(received).toMatchObject([
        {
          url: path,
          body: '{"resourceSpans":[]}',
          headers: { "x-api-key": "secret", "content-type": "application/json" },
        },
      ]);
      expect(received[0]?.headers.cookie).toBeUndefined();
    },
  );

  it.each(["/otlp", "/otlp/"])(
    "append the signal's path to the endpoint's path %s",
    async (path) => {
      await post(appWith(on(`${origin}${path}`)), "/v1/traces");

      expect(received.map(({ url }) => url)).toEqual(["/otlp/v1/traces"]);
    },
  );

  it("reject a request without a signed-in author", async () => {
    const app = appWith(on(origin), {
      mode: "pomerium",
      mcpHost: "airway-mcp.example.test",
      jwksUrl: "http://127.0.0.1:1/jwks.json",
    });

    expect((await post(app, "/v1/traces")).status).toBe(403);
    expect(received).toEqual([]);
  });

  it("reject a body over 1 MiB", async () => {
    const response = await post(appWith(on(origin)), "/v1/traces", {
      body: "x".repeat(1024 * 1024 + 1),
    });

    expect(response.status).toBe(413);
    expect(received).toEqual([]);
  });

  it("reject a request without a Content-Type", async () => {
    // Bytes, unlike a string, get no default Content-Type.
    const response = await appWith(on(origin)).request("/v1/traces", {
      method: "POST",
      body: new TextEncoder().encode("{}"),
    });

    expect(response.status).toBe(415);
    expect(received).toEqual([]);
  });

  it("replace the configured content headers with the browser's", async () => {
    const app = appWith(on(origin, { "content-type": "application/x-protobuf" }));
    await post(app, "/v1/traces", { headers: { "Content-Encoding": "gzip" } });

    expect(received).toMatchObject([
      { headers: { "content-type": "application/json", "content-encoding": "gzip" } },
    ]);
  });

  it("return the collector's status and Retry-After when the collector rejects the telemetry", async () => {
    collectorStatus = 429;
    collectorHeaders = { "Retry-After": "30" };
    const response = await post(appWith(on(origin)), "/v1/traces");

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
  });

  it("respond with 502 when the collector redirects", async () => {
    collectorStatus = 307;
    collectorHeaders = { Location: `${origin}/elsewhere` };

    expect((await post(appWith(on(origin)), "/v1/traces")).status).toBe(502);
    expect(received.map(({ url }) => url)).toEqual(["/v1/traces"]);
  });

  it("respond with 502 when the collector can't be reached", async () => {
    // Port 1 is closed, so the connection fails.
    expect((await post(appWith(on("http://127.0.0.1:1")), "/v1/traces")).status).toBe(502);
  });

  it("return 404 when browser telemetry is off", async () => {
    const app = appWith({ kind: "off", reason: "no_endpoint" });

    expect((await post(app, "/v1/traces")).status).toBe(404);
  });
});
