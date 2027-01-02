import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { OtlpTarget } from "../config.ts";
import type { Logger } from "../logger.ts";

// A batch of spans or web vitals is a few kilobytes, but a batch with long error stacks can be much
// larger.
const MAX_BODY_BYTES = 1024 * 1024;

const COLLECTOR_TIMEOUT = Temporal.Duration.from({ seconds: 10 });

function copyHeader(from: Headers, to: Headers, name: string): void {
  const value = from.get(name);

  if (value !== null) {
    to.set(name, value);
  }
}

/**
 * Serves `POST /traces` and `POST /logs`, which forward the web app's telemetry to the OTLP endpoint
 * that the server exports to. The browser can't reach that endpoint itself, and the endpoint's
 * headers can contain an API key that the browser must not see.
 *
 * The routes forward the body without parsing it, and return the collector's status and body. They
 * respond with 413 when the body is over 1 MiB, with 415 when the request has no Content-Type, and with 502 when the collector is unreachable or
 * responds with a redirect. `createApp` runs `requireAuthor` before these routes.
 */
export function routes({ endpoint, headers }: OtlpTarget, logger: Logger): Hono<AuthorEnv> {
  const app = new Hono<AuthorEnv>();
  const log = logger.child({ module: "browser-telemetry" });

  app.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "too_large" }, 413),
    }),
  );

  for (const signal of ["traces", "logs"]) {
    // OpenTelemetry appends the signal's path to the endpoint's own path.
    const url = new URL(`${endpoint.pathname.replace(/\/$/v, "")}/v1/${signal}`, endpoint);

    app.post(`/${signal}`, async (c) => {
      // Another site can send a request that has no Content-Type without a preflight, and in
      // tailscale mode Serve authenticates that request.
      const contentType = c.req.header("Content-Type");
      if (contentType === undefined) {
        return c.json({ error: "unsupported_media_type" }, 415);
      }

      const body = await c.req.arrayBuffer();
      const forwarded = new Headers(headers);
      forwarded.set("Content-Type", contentType);
      copyHeader(c.req.raw.headers, forwarded, "Content-Encoding");

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: forwarded,
          body,
          // Following a redirect could drop the body, or send the API key to another host.
          redirect: "error",
          signal: AbortSignal.timeout(COLLECTOR_TIMEOUT.total("milliseconds")),
        });

        if (!response.ok) {
          log.warn({ signal, status: response.status }, "collector rejected browser telemetry");
        }

        const returned = new Headers();
        copyHeader(response.headers, returned, "Content-Type");
        // Retry-After tells the browser's exporter how long to wait before it retries.
        copyHeader(response.headers, returned, "Retry-After");

        return new Response(response.body, { status: response.status, headers: returned });
      } catch (error) {
        log.warn({ err: error, signal }, "failed to forward browser telemetry");

        return c.json({ error: "collector_unavailable" }, 502);
      }
    });
  }

  return app;
}
