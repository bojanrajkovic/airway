import { Channel, type Author } from "@airway/contract/author";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { SpanStatusCode } from "@opentelemetry/api";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { errAsync, okAsync } from "neverthrow";
import { pino } from "pino";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ConnectionFailed } from "../../src/db/query.ts";
import { defineTool, INTERNAL_ERROR, type Tool, type ToolError } from "../../src/mcp/tool.ts";
import { call, connect, FAILING_SERVICES as services, type Called } from "../support/mcp.ts";

const { spans, metricReader } = inMemoryTelemetry();
const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const input = z.strictObject({ text: z.string() });

beforeEach(() => {
  spans.reset();
});

/** Returns the attributes of each mcp.server.operation.duration point since the last collect. */
async function durations(): Promise<Record<string, unknown>[]> {
  const { resourceMetrics } = await metricReader.collect();

  return resourceMetrics.scopeMetrics
    .flatMap((scope) => scope.metrics)
    .filter((metric) => metric.descriptor.name === "mcp.server.operation.duration")
    .flatMap((metric) => metric.dataPoints.map((point) => point.attributes));
}

type Observed = { result: Called; span: ReadableSpan | undefined };

/** Calls `tool` once through an MCP client and returns the result with the call's span. */
async function callOnce(tool: Tool): Promise<Observed> {
  await durations();
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "test", version: "0" });
    tool.register(server, { services, author: AGENT, logger: pino({ level: "silent" }) });

    return server;
  });
  const client = await connect(handler.fetch);

  const result = await call(client, tool.spec.name, { text: "secret" });
  const [span] = spans
    .getFinishedSpans()
    .filter((ended) => ended.name === `tools/call ${tool.spec.name}`);

  return { result, span };
}

const spec = {
  name: "echo",
  title: "Echo",
  description: "Returns its text.",
  input,
  access: "read" as const,
};
const NAMED = { "mcp.method.name": "tools/call", "gen_ai.tool.name": "echo" };

describe("defineTool", () => {
  it("returns the handler's text, and records a span and a duration without the arguments", async () => {
    const { result, span } = await callOnce(defineTool(spec, ({ text }) => okAsync(`got ${text}`)));

    expect(result).toEqual({ text: "got secret", isError: false });
    expect(span?.attributes).toEqual({ ...NAMED, "gen_ai.operation.name": "execute_tool" });
    expect(span?.status.code).toBe(SpanStatusCode.UNSET);
    expect(await durations()).toEqual([NAMED]);
  });

  it("returns a handler's error as an error result, and sets error.type to its kind", async () => {
    const { result, span } = await callOnce(
      defineTool(spec, () => errAsync({ kind: "query_error", message: "no such column" })),
    );

    expect(result).toEqual({ text: "no such column", isError: true });
    expect(span?.attributes["error.type"]).toBe("query_error");
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(await durations()).toEqual([{ ...NAMED, "error.type": "query_error" }]);
  });

  it("returns internal_error when the handler throws, and records the exception on the span", async () => {
    const { result, span } = await callOnce(
      defineTool(spec, () => {
        throw new TypeError("bug");
      }),
    );

    expect(result).toEqual({ text: INTERNAL_ERROR.message, isError: true });
    expect(span?.attributes["error.type"]).toBe("TypeError");
    expect(span?.events.map((event) => event.name)).toEqual(["exception"]);
    expect(await durations()).toEqual([{ ...NAMED, "error.type": "TypeError" }]);
  });

  it("returns the text or the ToolError that a handler's Promise resolves to", async () => {
    const answered = await callOnce(
      defineTool(spec, async ({ text }) => await Promise.resolve(`got ${text}`)),
    );
    spans.reset();
    const refused = await callOnce(
      defineTool(
        spec,
        async () => await Promise.resolve<ToolError>({ kind: "not_found", message: "no nights" }),
      ),
    );

    expect(answered.result).toEqual({ text: "got secret", isError: false });
    expect(answered.span?.status.code).toBe(SpanStatusCode.UNSET);
    expect(refused.result).toEqual({ text: "no nights", isError: true });
    expect(refused.span?.attributes["error.type"]).toBe("not_found");
    expect(refused.span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(await durations()).toContainEqual({ ...NAMED, "error.type": "not_found" });
  });

  it("returns internal_error and records unavailable as error.type when the database connection fails", async () => {
    const failed = new ConnectionFailed("connect_failed", { cause: new Error("refused") });

    const { result, span } = await callOnce(
      defineTool(spec, async () => await Promise.reject<string>(failed)),
    );

    expect(result).toEqual({ text: INTERNAL_ERROR.message, isError: true });
    expect(span?.attributes["error.type"]).toBe("unavailable");
    expect(await durations()).toEqual([{ ...NAMED, "error.type": "unavailable" }]);
  });

  it("sets `readOnlyHint` and `destructiveHint` to false for a write tool", async () => {
    const tool = defineTool({ ...spec, access: "write" }, () => okAsync(""));
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: "test", version: "0" });
      tool.register(server, { services, author: AGENT, logger: pino({ level: "silent" }) });

      return server;
    });
    const client = await connect(handler.fetch);

    const { tools } = await client.listTools();

    expect(tools[0]?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });
});
