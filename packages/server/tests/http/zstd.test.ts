import { zstdDecompressSync } from "node:zlib";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { compressWithZstd } from "../../src/http/zstd.ts";

const LARGE = { values: Array.from({ length: 2000 }, (_, i) => i % 7) };
const SMALL = { ok: true };

const app = new Hono()
  .use(compressWithZstd)
  .get("/large", (c) => c.json(LARGE))
  .get("/small", (c) => c.json(SMALL))
  .get("/form", () => {
    const form = new FormData();

    form.append("brp", new Blob([new Uint8Array(4000)]), "20300107_221500_BRP.edf");

    return new Response(form);
  })
  .get("/text", (c) => c.text("x".repeat(4000)));

const get = async (path: string, acceptEncoding?: string): Promise<Response> =>
  await app.request(
    path,
    acceptEncoding === undefined ? {} : { headers: { "Accept-Encoding": acceptEncoding } },
  );

describe("compressWithZstd", () => {
  it("compresses a JSON response over 1 KB for a request that accepts zstd", async () => {
    const response = await get("/large", "gzip, deflate, br, zstd");
    const body = Buffer.from(await response.arrayBuffer());

    expect(response.headers.get("Content-Encoding")).toBe("zstd");
    expect(response.headers.get("Vary")).toBe("Accept-Encoding");
    expect(response.headers.get("Content-Length")).toBe(String(body.byteLength));
    expect(body.byteLength).toBeLessThan(JSON.stringify(LARGE).length / 4);
    expect(JSON.parse(zstdDecompressSync(body).toString())).toStrictEqual(LARGE);
  });

  it("compresses a multipart/form-data response", async () => {
    const response = await get("/form", "zstd");
    const body = zstdDecompressSync(Buffer.from(await response.arrayBuffer()));

    expect(response.headers.get("Content-Encoding")).toBe("zstd");
    expect(response.headers.get("Vary")).toBe("Accept-Encoding");
    expect(body.byteLength).toBeGreaterThan(4000);
    expect(body.includes('name="brp"; filename="20300107_221500_BRP.edf"')).toBe(true);
  });

  it.each([
    ["a request without Accept-Encoding", "/large", undefined],
    ["a request that accepts gzip and br", "/large", "gzip, br"],
    ["a JSON response under 1 KB", "/small", "zstd"],
    ["a response that isn't JSON", "/text", "zstd"],
  ])("leaves the body uncompressed for %s", async (_case, path, acceptEncoding) => {
    const plain = await (await app.request(path)).text();
    const response = await get(path, acceptEncoding);

    expect(response.headers.get("Content-Encoding")).toBeNull();
    expect(await response.text()).toBe(plain);
  });

  it("sets Vary on a JSON response that it leaves uncompressed", async () => {
    expect((await get("/large", "gzip")).headers.get("Vary")).toBe("Accept-Encoding");
  });
});
