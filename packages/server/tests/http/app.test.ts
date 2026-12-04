import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CSP, CSP_NONCE } from "@airway/contract/csp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/http/app.ts";
import { alwaysReady, testContext } from "../support/context.ts";

let webRoot = "";

beforeAll(async () => {
  webRoot = await mkdtemp(path.join(tmpdir(), "airway-web-"));
  await mkdir(path.join(webRoot, "assets"));
  await writeFile(
    path.join(webRoot, "index.html"),
    `<!doctype html><meta property="csp-nonce" nonce="${CSP_NONCE}"><title>airway</title>`,
  );
  await writeFile(path.join(webRoot, "assets", "app-abc123.js"), "export {};");
  await writeFile(path.join(webRoot, "manifest.webmanifest"), '{"name":"airway"}');
});

afterAll(async () => {
  await rm(webRoot, { recursive: true, force: true });
});

const get = async (url: string): Promise<Response> =>
  await createApp(testContext(), { webRoot, readiness: alwaysReady }).request(url);

/** Resolves to the style nonce in a response's CSP header and the `nonce` attribute in the response body. */
type Nonces = { header: string; page: string };

/** Reads both nonces from a page response, and returns "" for each nonce that's missing. */
async function nonces(response: Response): Promise<Nonces> {
  const header = response.headers.get("content-security-policy") ?? "";
  const html = await response.text();

  return {
    header: /'nonce-(?<nonce>[^']+)'/v.exec(header)?.groups?.["nonce"] ?? "",
    page: /nonce="(?<nonce>[^"]+)"/v.exec(html)?.groups?.["nonce"] ?? "",
  };
}

describe("createApp", () => {
  it.each([
    ["/assets/app-abc123.js", 200, "export {};"],
    ["/assets/missing.js", 404, undefined],
    ["/manifest.webmanifest", 200, '{"name":"airway"}'],
    ["/missing.png", 404, undefined],
    ["/healthz", 200, '{"status":"ok"}'],
  ])("answers GET %s with status %i and exactly one CSP header", async (url, status, body) => {
    const response = await get(url);

    expect(response.status).toBe(status);
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    expect(response.headers.get("cache-control")).toBeNull();

    if (body !== undefined) {
      expect(await response.text()).toBe(body);
    }
  });

  it.each(["/explore", "/s/abc123"])(
    "answers GET %s with the page, whose style nonce matches the CSP header",
    async (url) => {
      const response = await get(url);
      const { header, page } = await nonces(response);

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(header).toMatch(/^[\w+\/]{22}==$/v);
      expect(page).toBe(header);
      expect(response.headers.get("content-security-policy")).toBe(
        CSP.replace("style-src 'self'", `style-src 'self' 'nonce-${header}'`),
      );
    },
  );

  it("generates a new nonce for each page response", async () => {
    const first = await nonces(await get("/"));
    const second = await nonces(await get("/"));

    expect(first.header).not.toBe(second.header);
  });
});
