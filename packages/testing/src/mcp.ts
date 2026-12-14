import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export type { Client } from "@modelcontextprotocol/client";

/**
 * Connects an MCP client to the server at `url` over Streamable HTTP. When the caller passes
 * `fetch`, the client sends every HTTP request through it. The caller closes the client that this
 * function returns.
 */
export async function connectClient(url: URL, fetch?: typeof globalThis.fetch): Promise<Client> {
  const client = new Client({ name: "airway-tests", version: "0" });

  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, fetch === undefined ? {} : { fetch }),
    );
  } catch (error) {
    await client.close();

    throw error;
  }

  return client;
}

/** The text of a tool's result, and whether the tool reported an error. */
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
