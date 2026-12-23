import { context } from "@opentelemetry/api";
import { getRPCMetadata, RPCType } from "@opentelemetry/core";
import type { MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";

/**
 * Records the request's route template, such as `/trpc/*`, for the HTTP instrumentation. When the
 * response finishes, the instrumentation sets it as `http.route` on the server span and the request
 * duration metric, and renames the span after the method and route, such as `GET /trpc/*`. When no
 * route matches, the instrumentation names the span after the method alone, such as `GET`.
 *
 * Hono registers app-wide middleware as `ALL /*`, so this middleware skips those entries and takes
 * the first remaining matched route.
 */
export const recordHttpRoute: MiddlewareHandler = async (c, next) => {
  const route = matchedRoutes(c).find(({ method, path }) => !(method === "ALL" && path === "/*"));
  const metadata = getRPCMetadata(context.active());
  if (route !== undefined && metadata?.type === RPCType.HTTP) {
    metadata.route = route.path;
  }

  await next();
};
