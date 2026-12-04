import { McpServer } from "@modelcontextprotocol/server";
import pkg from "../../package.json" with { type: "json" };
import type { Tool, ToolDeps } from "./tool.ts";
import { runSql } from "./tools/run-sql.ts";

/** Lists every tool the server offers. */
export const TOOLS: Tool[] = [runSql];

/** Builds the MCP server for one request, with every tool bound to the request's author. */
export function buildServer(deps: ToolDeps): McpServer {
  const server = new McpServer({ name: "airway", version: pkg.version });

  for (const tool of TOOLS) {
    tool.register(server, deps);
  }

  return server;
}
