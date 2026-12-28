import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CSP } from "@airway/contract/csp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alwaysReady, testApp, testCore, testDb } from "../support/core.ts";

const PAGE = "<!doctype html><title>airway</title>";
let webRoot = "";

beforeAll(async () => {
  webRoot = await mkdtemp(path.join(tmpdir(), "airway-web-"));
  await mkdir(path.join(webRoot, "assets"));
  await writeFile(path.join(webRoot, "index.html"), PAGE);
  await writeFile(path.join(webRoot, "assets", "app-abc123.js"), "export {};");
  await writeFile(path.join(webRoot, "manifest.webmanifest"), '{"name":"airway"}');
});

afterAll(async () => {
  await rm(webRoot, { recursive: true, force: true });
});

const get = async (url: string): Promise<Response> =>
  await testApp(testCore(), testDb(), { webRoot, checkReadiness: alwaysReady }).request(url);

describe("createApp", () => {
  it.each([
    ["/assets/app-abc123.js", 200, "export {};"],
    ["/assets/missing.js", 404, undefined],
    ["/manifest.webmanifest", 200, '{"name":"airway"}'],
    ["/missing.png", 404, undefined],
    ["/healthz", 200, '{"status":"ok"}'],
  ])("responds to GET %s with status %i and exactly one CSP header", async (url, status, body) => {
    const response = await get(url);

    expect(response.status).toBe(status);
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    expect(response.headers.get("cache-control")).toBeNull();

    if (body !== undefined) {
      expect(await response.text()).toBe(body);
    }
  });

  it.each(["/explore", "/s/abc123"])("responds to GET %s with the page", async (url) => {
    const response = await get(url);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    expect(await response.text()).toBe(PAGE);
  });

  it("responds with 503 and omits the error's details when the database can't be reached", async () => {
    // Port 1 is closed, so the connection fails.
    const app = testApp(testCore(), testDb("postgres://airway:secret@127.0.0.1:1/airway"), {
      webRoot: undefined,
      checkReadiness: alwaysReady,
    });

    const response = await app.request("/recordings/2030-01-07");

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Service Unavailable");
  });

  it("responds with 500 and omits the error's details for any other error", async () => {
    const app = testApp(testCore(), testDb(), {
      webRoot: undefined,
      checkReadiness: async () => await Promise.reject(new Error("the synthetic failure")),
    });

    const response = await app.request("/readyz");

    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Internal Server Error");
  });
});
