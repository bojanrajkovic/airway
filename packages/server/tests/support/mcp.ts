import { type Client, connectClient } from "@airway/testing/mcp";
import { errAsync } from "neverthrow";
import { onTestFinished } from "vitest";
import type { ToolServices } from "../../src/mcp/tool.ts";

export { call, type Called } from "@airway/testing/mcp";

/** Holds services whose every call fails. A test replaces the services that its tool uses. */
export const FAILING_SERVICES: ToolServices = {
  runs: {
    runSql: () => errAsync({ kind: "cancelled" }),
    runSpec: () => errAsync({ kind: "cancelled" }),
  },
  imported: {
    web: { read: () => errAsync({ kind: "cancelled" }) },
    mcp: { read: () => errAsync({ kind: "cancelled" }) },
  },
  summary: {
    web: { range: () => errAsync({ kind: "cancelled" }) },
    mcp: { range: () => errAsync({ kind: "cancelled" }) },
  },
  waveform: {
    web: { open: () => errAsync({ kind: "cancelled" }) },
    mcp: { open: () => errAsync({ kind: "cancelled" }) },
  },
  notes: {
    list: () => errAsync({ kind: "unavailable", cause: null }),
    add: () => errAsync({ kind: "unavailable", cause: null }),
    link: () => "",
  },
  findings: { save: () => errAsync({ kind: "cancelled" }) },
};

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
