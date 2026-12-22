import { type Client, connectClient } from "@airway/testing/mcp";
import { errAsync } from "neverthrow";
import { onTestFinished } from "vitest";
import { ConnectionFailed } from "../../src/db/query.ts";
import type { RunRefused } from "../../src/db/run.ts";
import type { ToolServices } from "../../src/mcp/tool.ts";

export { call, type Called } from "@airway/testing/mcp";

const cancelled = async (): Promise<RunRefused> => await Promise.resolve({ kind: "cancelled" });

const unavailable = async (): Promise<never> =>
  await Promise.reject(new ConnectionFailed("connect_failed", {}));

/** Holds services whose every call fails. A test replaces the services that its tool uses. */
export const FAILING_SERVICES: ToolServices = {
  runs: {
    runSql: () => errAsync({ kind: "cancelled" }),
    runSpec: () => errAsync({ kind: "cancelled" }),
  },
  imported: { read: cancelled },
  summary: { range: cancelled },
  waveform: { open: () => errAsync({ kind: "cancelled" }) },
  notes: {
    list: unavailable,
    add: unavailable,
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
