import { type Client, connectClient } from "@airway/testing/mcp";
import { onTestFinished } from "vitest";
import type { McpChannel } from "../../src/runtime/channel.ts";
import { testCore, testDb, testServices } from "./core.ts";

export { call, type Called } from "@airway/testing/mcp";

/**
 * Returns an `McpChannel` with real services and an unreachable database. A test uses `vi.spyOn` to
 * replace the methods that its tool calls. Any other method that queries the database fails.
 */
export const mcpServices = (): McpChannel => testServices(testCore(), testDb()).mcp;

/** Connects an MCP client that sends each of its HTTP requests to `serve`. */
export async function connect(
  serve: (request: Request) => Response | Promise<Response>,
): Promise<Client> {
  const client = await connectClient(
    new URL("http://airway.example.test/mcp"),
    async (url, init) => await serve(new Request(url, init)),
  );
  onTestFinished(async () => {
    await client.close();
  });

  return client;
}
