import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import type { AuthorEnv } from "../auth/middleware.ts";
import type { Logger } from "../logger.ts";
import type { StatusService } from "../status.ts";
import { buildInstructions } from "./instructions.ts";
import { buildServer } from "./server.ts";
import type { ToolServices } from "./tool.ts";

// The methods whose responses contain the server's instructions.
const CONNECTING: readonly unknown[] = ["initialize", "server/discover"];

/**
 * Returns true when `body` contains a message whose method is in `CONNECTING`. Returns false when
 * `body` isn't JSON, because the SDK returns the parse error for that body.
 */
async function connects(body: Request): Promise<boolean> {
  const parsed: unknown = await body.json().catch(() => undefined);

  return [parsed]
    .flat()
    .some(
      (message) =>
        typeof message === "object" &&
        message !== null &&
        "method" in message &&
        CONNECTING.includes(message.method),
    );
}

/**
 * Serves MCP over streamable HTTP at the path it's mounted on. Every request gets its own server,
 * so the endpoint is stateless and a client keeps working after a restart without reconnecting.
 * `createApp` mounts `requireAuthor` in front of these routes.
 *
 * The handler reads the status only when a client connects, so a tool call doesn't wait for the read.
 */
export function routes(
  logger: Logger,
  services: ToolServices & { status: Pick<StatusService, "readForAgent"> },
): Hono<AuthorEnv> {
  const app = new Hono<AuthorEnv>();
  const log = logger.child({ module: "mcp" });

  app.all("/", async (c) => {
    const request = c.req.raw;
    // The SDK reads the body of `request`, so `connects` needs a copy. The SDK calls the function
    // below only when the body is within the SDK's size limit, so `connects` never reads an oversized
    // body.
    const copy = request.clone();
    const handler = createMcpHandler(
      async () => {
        const instructions = (await connects(copy))
          ? buildInstructions(await services.status.readForAgent(request.signal))
          : undefined;

        return buildServer({ services, author: c.var.author, logger }, instructions);
      },
      {
        onerror: (error) => {
          log.warn({ err: error }, "mcp request failed");
        },
      },
    );

    return await handler.fetch(request);
  });

  return app;
}
