import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { AppContext } from "../runtime/context.ts";
import { buildInstructions } from "./instructions.ts";
import { buildServer } from "./server.ts";
import type { ToolServices } from "./tool.ts";

/**
 * Serves MCP over streamable HTTP at the path it's mounted on. Every request gets its own server,
 * so the endpoint is stateless and a client keeps working after a restart without reconnecting.
 * `createApp` mounts `requireAuthor` in front of these routes.
 */
export function routes(ctx: AppContext, services: ToolServices): Hono<AuthorEnv> {
  const app = new Hono<AuthorEnv>();
  const log = ctx.logger.child({ module: "mcp" });

  app.all("/", async (c) => {
    const { signal } = c.req.raw;
    const today = ctx.clock().toZonedDateTimeISO(ctx.config.timeZone).toPlainDate();
    const handler = createMcpHandler(
      async () => {
        // A failed read is already logged, and the instructions then leave the device out.
        const deviceModel = await services.imported.read(signal).match(
          (imported) => imported.deviceModel,
          () => null,
        );
        const instructions = buildInstructions({
          profile: ctx.config.patient,
          deviceModel,
          today,
        });

        return buildServer({ services, author: c.var.author, logger: ctx.logger }, instructions);
      },
      {
        onerror: (error) => {
          log.warn({ err: error }, "mcp request failed");
        },
      },
    );

    return await handler.fetch(c.req.raw);
  });

  return app;
}
