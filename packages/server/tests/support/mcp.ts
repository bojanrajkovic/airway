import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { errAsync } from "neverthrow";
import { onTestFinished } from "vitest";
import type { ToolServices } from "../../src/mcp/tool.ts";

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
  const client = new Client({ name: "airway-tests", version: "0" });
  onTestFinished(async () => {
    await client.close();
  });

  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://airway.example.test/mcp"), {
      fetch: async (url, init) => await serve(new Request(url, init)),
    }),
  );

  return client;
}

export type Called = { text: string; isError: boolean };

/** Calls a tool and returns the text of its result. */
export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<Called> {
  const result = await client.callTool({ name, arguments: args });
  const [block] = result.content;

  return {
    text: block?.type === "text" ? block.text : "",
    isError: result.isError === true,
  };
}
