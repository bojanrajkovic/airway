import { describe, expect, it } from "vitest";
import { createApp } from "../../src/http/app.ts";
import { alwaysReady, testContext } from "../support/context.ts";
import { call, connect } from "../support/mcp.ts";

const app = createApp(testContext(), { webRoot: undefined, readiness: alwaysReady });

describe("/mcp", () => {
  it("lists the tools, marks add_note as the only one that writes, and gives run_sql one `sql` string", async () => {
    const client = await connect(async (request) => await app.request(request));

    const { tools } = await client.listTools();

    const runSql = tools.find((tool) => tool.name === "run_sql");

    expect(tools.map((tool) => tool.name)).toEqual([
      "describe_datasets",
      "run_query",
      "run_sql",
      "summarize_nights",
      "list_notes",
      "add_note",
    ]);
    expect(tools.map((tool) => tool.annotations)).toEqual(
      tools.map(({ name }) =>
        name === "add_note"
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
