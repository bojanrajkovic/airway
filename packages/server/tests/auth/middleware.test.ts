import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Hono } from "hono";
import { alwaysReady, testApp, testCore, testDb } from "../support/core.ts";
import { MCP_HOST, testIssuer, UI_HOST, type MintOptions } from "../support/tokens.ts";

const issuer = testIssuer();
const NOW = Temporal.Instant.from("2026-01-15T12:00:00Z");
const TOKEN_HEADER = "X-Pomerium-Jwt-Assertion";

let webRoot = "";

beforeAll(async () => {
  webRoot = await mkdtemp(path.join(tmpdir(), "airway-web-"));
  await writeFile(path.join(webRoot, "index.html"), "<!doctype html><title>airway</title>");
});
afterAll(async () => {
  await rm(webRoot, { recursive: true, force: true });
});

/**
 * Builds the app with Pomerium checks on. The app fetches its keys from `jwksUrl`, which defaults
 * to the test issuer's JWKS.
 */
function pomeriumApp(jwksUrl = issuer.jwksUrl()): Hono {
  const base = testCore({ clock: () => NOW });

  return testApp(
    {
      ...base,
      config: {
        ...base.config,
        auth: { mode: "pomerium", mcpHost: MCP_HOST, jwksUrl },
      },
    },
    testDb(),
    { webRoot, checkReadiness: alwaysReady },
  );
}

const mint = async (options: MintOptions): Promise<string> => await issuer.mint(NOW, options);

describe("requireAuthor with Pomerium", () => {
  // A token for another host has the wrong iss and aud; jose checks iss first.
  it.each<[string, string, () => Promise<Record<string, string>>, string]>([
    [
      "a request with no token",
      "/trpc/ping",
      async () => await Promise.resolve({}),
      "missing_identity",
    ],
    [
      "a token from another key",
      "/trpc/ping",
      async () => ({ [TOKEN_HEADER]: await mint({ host: UI_HOST, foreignKey: true }) }),
      "invalid_identity",
    ],
    [
      "an alg none token",
      "/trpc/ping",
      async () => await Promise.resolve({ [TOKEN_HEADER]: issuer.unsigned(NOW, UI_HOST) }),
      "invalid_identity",
    ],
    [
      "an expired token",
      "/trpc/ping",
      async () => ({
        [TOKEN_HEADER]: await mint({ host: UI_HOST, expiresAt: NOW.subtract({ seconds: 1 }) }),
      }),
      "expired",
    ],
    [
      "a malformed token",
      "/trpc/ping",
      async () => await Promise.resolve({ [TOKEN_HEADER]: "not-a-token" }),
      "invalid_identity",
    ],
    [
      "a token without an email",
      "/trpc/ping",
      async () => ({ [TOKEN_HEADER]: await mint({ host: UI_HOST, noEmail: true }) }),
      "invalid_identity",
    ],
    [
      "a token for another audience",
      "/trpc/ping",
      async () => ({ [TOKEN_HEADER]: await mint({ host: UI_HOST, audience: MCP_HOST }) }),
      "wrong_audience",
    ],
    [
      "a UI token",
      "/mcp",
      async () => ({ [TOKEN_HEADER]: await mint({ host: UI_HOST }) }),
      "wrong_issuer",
    ],
    [
      "an MCP token",
      "/trpc/ping",
      async () => ({ [TOKEN_HEADER]: await mint({ host: MCP_HOST }) }),
      "wrong_issuer",
    ],
    [
      "a token for a spoofed Host",
      "/trpc/ping",
      async () => ({
        Host: "evil.example.test",
        "X-Forwarded-Host": "evil.example.test",
        [TOKEN_HEADER]: await mint({ host: "evil.example.test" }),
      }),
      "wrong_issuer",
    ],
  ])("returns 403 for %s on %s", async (_, url, headers, kind) => {
    const response = await pomeriumApp().request(url, { headers: await headers() });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: kind });
  });

  it("answers 503 when the JWKS can't be fetched, since the token may be fine", async () => {
    const app = pomeriumApp("http://127.0.0.1:9/jwks.json");

    const response = await app.request("/trpc/ping", {
      headers: { [TOKEN_HEADER]: await mint({ host: UI_HOST }) },
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "provider_unavailable" });
  });

  it.each([
    ["/trpc/ping", UI_HOST],
    ["/mcp", MCP_HOST],
  ])("lets through a valid token issued for the host that serves %s", async (url, host) => {
    const response = await pomeriumApp().request(url, {
      headers: { [TOKEN_HEADER]: await mint({ host }) },
    });

    // These paths have no handler yet, so any status but 403 or 503 shows the token passed.
    expect(response.status).not.toBe(403);
    expect(response.status).not.toBe(503);
  });

  it("fetches the JWKS once for all mounts", async () => {
    const app = pomeriumApp();
    const before = issuer.fetches();

    await app.request("/trpc/ping", {
      headers: { [TOKEN_HEADER]: await mint({ host: UI_HOST }) },
    });
    await app.request("/mcp", { headers: { [TOKEN_HEADER]: await mint({ host: MCP_HOST }) } });

    expect(issuer.fetches() - before).toBe(1);
  });

  it.each(["/healthz", "/explore"])("serves %s with no token", async (url) => {
    expect((await pomeriumApp().request(url)).status).toBe(200);
  });
});

describe("requireAuthor with Tailscale", () => {
  const tailscaleApp = (): Hono => {
    const base = testCore();

    return testApp({ ...base, config: { ...base.config, auth: { mode: "tailscale" } } }, testDb(), {
      webRoot,
      checkReadiness: alwaysReady,
    });
  };

  it.each(["/trpc/ping", "/mcp"])(
    "returns 403 for a request with no identity headers on %s",
    async (url) => {
      const response = await tailscaleApp().request(url);

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "missing_identity" });
    },
  );

  it("lets a request with a login through", async () => {
    const response = await tailscaleApp().request("/trpc/ping", {
      headers: { "Tailscale-User-Login": "sam@example.test" },
    });

    expect(response.status).not.toBe(403);
  });
});

describe("requireAuthor with auth off", () => {
  it("lets a request with no token through", async () => {
    const response = await testApp(testCore(), testDb(), {
      webRoot,
      checkReadiness: alwaysReady,
    }).request("/trpc/ping");

    expect(response.status).not.toBe(403);
  });
});
