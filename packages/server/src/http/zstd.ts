import { promisify } from "node:util";
import { zstdCompress } from "node:zlib";
import { trace } from "@opentelemetry/api";
import type { MiddlewareHandler } from "hono";
import {
  ATTR_AIRWAY_HTTP_RESPONSE_UNCOMPRESSED_SIZE,
  ATTR_HTTP_RESPONSE_BODY_SIZE,
} from "../attributes.ts";

const compress = promisify(zstdCompress);
// A body under 1 KB already fits in one packet, so the middleware leaves it uncompressed.
const MIN_BYTES = 1024;

/** Returns true when an `Accept-Encoding` header lists zstd, as in `gzip, deflate, br, zstd`. */
function acceptsZstd(header: string | undefined): boolean {
  return (header ?? "")
    .split(",")
    .some((entry) => entry.split(";")[0]?.trim().toLowerCase() === "zstd");
}

// tRPC responds with JSON, and `/recordings` responds with a multipart form of a night's
// recording files.
const COMPRESSED_TYPES = ["application/json", "multipart/form-data"];

/**
 * Compresses a JSON or `multipart/form-data` response of 1 KB or more with zstd when the
 * request's `Accept-Encoding` lists zstd. Adds `Vary: Accept-Encoding` to every JSON or
 * `multipart/form-data` response, so a cache stores the compressed and the uncompressed response
 * separately. For a request that accepts zstd, the request's span records the body's size before
 * and after compression.
 */
export const compressWithZstd: MiddlewareHandler = async (c, next) => {
  await next();

  const type = c.res.headers.get("Content-Type") ?? "";

  if (
    !COMPRESSED_TYPES.some((prefix) => type.startsWith(prefix)) ||
    c.res.headers.has("Content-Encoding")
  ) {
    return;
  }

  c.res.headers.append("Vary", "Accept-Encoding");

  if (!acceptsZstd(c.req.header("Accept-Encoding"))) {
    return;
  }

  const plain = Buffer.from(await c.res.arrayBuffer());
  const body = plain.byteLength < MIN_BYTES ? plain : await compress(plain);

  c.res = new Response(body, c.res);
  c.res.headers.set("Content-Length", String(body.byteLength));

  if (body !== plain) {
    c.res.headers.set("Content-Encoding", "zstd");
  }

  trace.getActiveSpan()?.setAttributes({
    [ATTR_HTTP_RESPONSE_BODY_SIZE]: body.byteLength,
    [ATTR_AIRWAY_HTTP_RESPONSE_UNCOMPRESSED_SIZE]: plain.byteLength,
  });
};
