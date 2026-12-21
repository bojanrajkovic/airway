import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Channel } from "@airway/contract/author";
import { Hono } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import { NOTHING_IMPORTED } from "../query/imported-data-service.ts";
import type { CoreModule } from "../runtime/core.ts";
import { toAppStatus } from "../status.ts";
import { buildInstructions } from "./instructions.ts";
import { buildServer } from "./server.ts";
import type { ToolServices } from "./tool.ts";

/**
 * Serves MCP over streamable HTTP at the path it's mounted on. Every request gets its own server,
 * so the endpoint is stateless and a client keeps working after a restart without reconnecting.
 * `createApp` mounts `requireAuthor` in front of these routes.
 */
export function routes(core: CoreModule, services: Record<Channel, ToolServices>): Hono<AuthorEnv> {
  const app = new Hono<AuthorEnv>();
  const log = core.logger.child({ module: "mcp" });

  app.all("/", async (c) => {
    const { signal } = c.req.raw;
    const handler = createMcpHandler(
      async () => {
        // A failed read is already logged, and the instructions then leave the device out.
        const { author } = c.var;
        const channel = services[author.channel];
        const imported = await channel.imported.read(signal).unwrapOr(NOTHING_IMPORTED);
        const instructions = buildInstructions(toAppStatus(core, imported));

        return buildServer({ services: channel, author, logger: core.logger }, instructions);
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
