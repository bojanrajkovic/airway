import { describe, expect, it } from "vitest";
import { createApp } from "../../src/http/app.ts";
import { alwaysReady, testContext } from "../support/context.ts";
import { call, connect } from "../support/mcp.ts";

const app = createApp(testContext(), { webRoot: undefined, readiness: alwaysReady });

describe("/mcp", () => {
  it("lists run_sql as a read-only tool that takes one `sql` string", async () => {
    const client = await connect(async (request) => await app.request(request));

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["run_sql"]);
    expect(tools[0]?.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tools[0]?.inputSchema).toMatchObject({
      required: ["sql"],
      additionalProperties: false,
    });
  });

  it("rejects arguments that don't match the tool's input, before the tool runs", async () => {
    const client = await connect(async (request) => await app.request(request));

    const result = await call(client, "run_sql", { sql: "" });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("sql");
  });

  it("responds to GET with 405, because the endpoint is stateless", async () => {
    const response = await app.request("/mcp", { headers: { accept: "text/event-stream" } });

    expect(response.status).toBe(405);
  });
});
