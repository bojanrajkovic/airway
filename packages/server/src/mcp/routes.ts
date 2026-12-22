import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Channel } from "@airway/contract/author";
import { Hono } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { Logger } from "../logger.ts";
import type { StatusService } from "../status.ts";
import { buildInstructions } from "./instructions.ts";
import { buildServer } from "./server.ts";
import type { ToolServices } from "./tool.ts";

/**
 * Serves MCP over streamable HTTP at the path it's mounted on. Every request gets its own server,
 * so the endpoint is stateless and a client keeps working after a restart without reconnecting.
 * `createApp` mounts `requireAuthor` in front of these routes.
 */
export function routes(
  logger: Logger,
  services: Record<Channel, ToolServices & { status: Pick<StatusService, "readOrEmpty"> }>,
): Hono<AuthorEnv> {
  const app = new Hono<AuthorEnv>();
  const log = logger.child({ module: "mcp" });

  app.all("/", async (c) => {
    const { signal } = c.req.raw;
    const handler = createMcpHandler(
      async () => {
        const { author } = c.var;
        const channel = services[author.channel];
        const instructions = buildInstructions(await channel.status.readOrEmpty(signal));

        return buildServer({ services: channel, author, logger }, instructions);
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
