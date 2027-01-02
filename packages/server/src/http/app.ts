import { readFile } from "node:fs/promises";
import path from "node:path";
import { CSP } from "@airway/contract/csp";
import { serveStatic } from "@hono/node-server/serve-static";
import { trpcServer } from "@hono/trpc-server";
import { Hono, type Context } from "hono";
import { createIdentifier } from "../auth/identity.ts";
import { requireAuthor, type AuthorEnv } from "../auth/middleware.ts";
import { getErrorKind } from "../db/query.ts";
import { routes as mcpRoutes } from "../mcp/routes.ts";
import { routes as browserTelemetryRoutes } from "../browser-telemetry/routes.ts";
import type { McpChannel, WebChannel } from "../runtime/channel.ts";
import type { CoreModule } from "../runtime/core.ts";
import type { Readiness } from "../runtime/startup.ts";
import { getCurrentTraceparent } from "../telemetry.ts";
import { createContext } from "../trpc/context.ts";
import { appRouter } from "../trpc/router.ts";
import { routes as waveformRoutes } from "../waveform/routes.ts";
import { recordHttpRoute } from "./route.ts";
import { compressWithZstd } from "./zstd.ts";

/**
 * The tRPC procedures and the recordings routes call the services in `web`, and the MCP tools call
 * the services in `mcp`. Passing one channel in place of the other is a type error, because each
 * class's `channel` field has its own literal type.
 */
type Channels = { web: WebChannel; mcp: McpChannel };

export type AppOptions = {
  /**
   * `webRoot` is the directory that holds the web build, next to the server bundle. It's undefined
   * when there's no web build. Under `pnpm dev`, for example, Vite serves the web app and the
   * server serves only the API.
   */
  webRoot: string | undefined;
  /** Computes the /readyz response. */
  checkReadiness: () => Promise<Readiness>;
};

// Matches a root-level path that ends in .png, .svg, or .webmanifest, such as /icon-192.png.
const PUBLIC_FILE = "/:file{[\\w-]+\\.(?:png|svg|webmanifest)}";

/**
 * Adds a `<meta name="traceparent">` tag with the request's trace context to the page, so the web
 * app's page spans join the request's trace. The web app sends telemetry only when the tag is present.
 */
function addTraceparent(html: string): string {
  const traceparent = getCurrentTraceparent();

  return traceparent === null
    ? html
    : html.replace("</head>", `<meta name="traceparent" content="${traceparent}" /></head>`);
}

/**
 * Builds airway's HTTP app. To add a module that serves HTTP, mount its sub-app here with
 * `app.route(path, routes(…))`, before the deep-link fallback.
 */
export function createApp(
  core: CoreModule,
  { web, mcp }: Channels,
  { webRoot, checkReadiness }: AppOptions,
): Hono {
  const app = new Hono();
  const { config, logger, clock } = core;
  const log = logger.child({ module: "http" });

  app.use(recordHttpRoute);
  // Sets the header after the handler runs, so 404 and error responses include the policy too.
  app.use(async (c, next) => {
    await next();

    c.header("Content-Security-Policy", CSP);
  });
  app.onError((error, c) => {
    log.error({ err: error, method: c.req.method }, "request failed");

    return getErrorKind(error) === "unavailable"
      ? c.text("Service Unavailable", 503)
      : c.text("Internal Server Error", 500);
  });

  app.get("/healthz", (c) => c.json({ status: "ok" }));
  app.get("/readyz", async (c) => {
    const answer = await checkReadiness();

    return c.json(answer, answer.status === "ready" ? 200 : 503);
  });

  // requireAuthor is mounted here, rather than in each module, so it covers every route under these
  // paths. The mounts share one identifier, so the server fetches and caches one JWKS.
  const identify = createIdentifier(config, logger, clock);
  app.use("/trpc/*", requireAuthor(identify, web.channel));
  app.use("/recordings/*", requireAuthor(identify, web.channel));
  app.use("/mcp", requireAuthor(identify, mcp.channel));

  // zstd runs only on /trpc/* and /recordings/*, so /mcp responses stay uncompressed.
  app.use("/trpc/*", compressWithZstd);
  app.use("/recordings/*", compressWithZstd);
  app.use(
    "/trpc/*",
    trpcServer({
      router: appRouter,
      endpoint: "/trpc",
      // Explorer queries can be long, so the client may send them as POST.
      allowMethodOverride: true,
      createContext: (_options, c: Context<AuthorEnv>) => createContext(logger, web, c),
    }),
  );

  app.route("/mcp", mcpRoutes(logger, mcp));
  app.route("/recordings", waveformRoutes(web));

  const { browserTelemetry } = config;

  if (browserTelemetry.kind === "on") {
    app.use("/v1/*", requireAuthor(identify, web.channel));
    app.route("/v1", browserTelemetryRoutes(browserTelemetry.target, logger));
  }

  if (webRoot !== undefined) {
    // Built assets have hashed names, so a request for a missing asset returns 404 instead of the
    // web app's page.
    app.use("/assets/*", serveStatic({ root: webRoot }));
    app.get("/assets/*", async (c) => await c.notFound());
    // Vite copies public/ to the build root without hashing the names, so the manifest and icons are
    // outside /assets.
    app.use(PUBLIC_FILE, serveStatic({ root: webRoot }));
    app.get(PUBLIC_FILE, async (c) => await c.notFound());
    // Any other GET is a client-side route and returns index.html. no-cache makes the browser
    // revalidate index.html, because a stale copy links to assets that a new build removed.
    app.get("*", async (c) => {
      const html = await readFile(path.join(webRoot, "index.html"), "utf8");

      c.header("Cache-Control", "no-cache");

      return c.html(browserTelemetry.kind === "on" ? addTraceparent(html) : html);
    });
  }

  return app;
}
