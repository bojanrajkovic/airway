import { RuleSet } from "@airway/contract/profile";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { describe, expect, it, onTestFinished } from "vitest";
import { routes } from "../../src/mcp/routes.ts";
import type { AgentStatus } from "../../src/status.ts";
import { alwaysReady, testApp, testCore, testDb } from "../support/core.ts";
import { call, connect, FAILING_SERVICES } from "../support/mcp.ts";

const app = testApp(testCore(), testDb(), { webRoot: undefined, readiness: alwaysReady });

describe("/mcp", () => {
  it("lists the tools, marks add_note and save_finding as the ones that write, gives run_sql one `sql` string, and gives save_finding a `short_link` string", async () => {
    const client = await connect(async (request) => await app.request(request));

    const { tools } = await client.listTools();

    const runSql = tools.find((tool) => tool.name === "run_sql");

    expect(tools.map((tool) => tool.name)).toEqual([
      "describe_datasets",
      "run_query",
      "run_sql",
      "summarize_nights",
      "open_waveform",
      "list_notes",
      "add_note",
      "save_finding",
    ]);
    expect(tools.map((tool) => tool.annotations)).toEqual(
      tools.map(({ name }) =>
        name === "add_note" || name === "save_finding"
          ? {
              readOnlyHint: false,
              destructiveHint: false,
              idempotentHint: false,
              openWorldHint: false,
            }
          : { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      ),
    );
    expect(runSql?.inputSchema).toMatchObject({
      required: ["sql"],
      additionalProperties: false,
    });
    expect(tools.find((tool) => tool.name === "save_finding")?.inputSchema).toMatchObject({
      properties: { short_link: { type: "string" } },
      required: ["short_link", "body"],
    });
  });

  it("connects a client when the database is unreachable, and sends instructions that say the read failed", async () => {
    // testDb()'s host doesn't resolve, so the read fails.
    const client = await connect(async (request) => await app.request(request));

    const instructions = client.getInstructions();

    expect(instructions).toContain("airway couldn't read its data when you connected");
    expect(instructions).not.toContain("no data has been imported");
    expect(instructions).toContain("Test Patient is 13 years old");
    expect(instructions).toContain("Today the rule set is pediatric.");
  });

  it("rejects arguments that don't match the tool's input, before the tool runs", async () => {
    const client = await connect(async (request) => await app.request(request));

    const result = await call(client, "run_sql", { sql: "" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("sql");
  });

  // A client on a 2025 protocol version connects with `initialize`. A client that negotiates the
  // protocol version sends `server/discover` first.
  it.each([
    ["initialize", "legacy"],
    ["server/discover", "auto"],
  ] as const)("reads the status only for %s", async (_method, mode) => {
    let reads = 0;
    const readForAgent = async (): Promise<AgentStatus> => {
      reads += 1;

      return await Promise.resolve({
        displayName: "Test Patient",
        age: { years: 13, months: 7 },
        ruleSet: RuleSet.Pediatric,
        device: { kind: "known", model: "TestDevice 1" },
      });
    };

    const mcp = routes(pino({ level: "silent" }), {
      ...FAILING_SERVICES,
      status: { readForAgent },
    });
    const client = new Client(
      { name: "airway-tests", version: "0" },
      { versionNegotiation: { mode } },
    );
    onTestFinished(async () => {
      await client.close();
    });

    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://airway.example.test/"), {
        fetch: async (url, init) => await mcp.request(new Request(url, init)),
      }),
    );
    const { tools } = await client.listTools();

    await call(client, "describe_datasets", {});

    expect(client.getInstructions()).toContain("The device is a TestDevice 1.");
    expect(tools).not.toHaveLength(0);
    expect(reads).toBe(1);
  });

  it("returns the SDK's parse error for a body that isn't JSON", async () => {
    const response = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: "{",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: -32_700 } });
  });

  it("responds to GET with 405, because the endpoint is stateless", async () => {
    const response = await app.request("/mcp", { headers: { accept: "text/event-stream" } });

    expect(response.status).toBe(405);
  });
});
