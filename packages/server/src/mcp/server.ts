import { McpServer } from "@modelcontextprotocol/server";
import pkg from "../../package.json" with { type: "json" };
import type { Tool, ToolDeps } from "./tool.ts";
import { addNote } from "./tools/add-note.ts";
import { describeDatasetsTool } from "./tools/describe-datasets.ts";
import { getNote } from "./tools/get-note.ts";
import { listNoteVersions } from "./tools/list-note-versions.ts";
import { listNotes } from "./tools/list-notes.ts";
import { openWaveform } from "./tools/open-waveform.ts";
import { runQuery } from "./tools/run-query.ts";
import { runSql } from "./tools/run-sql.ts";
import { saveFinding } from "./tools/save-finding.ts";
import { summarizeNights } from "./tools/summarize-nights.ts";
import { updateNote } from "./tools/update-note.ts";

/** Lists every tool the server offers. */
const TOOLS: Tool[] = [
  describeDatasetsTool,
  runQuery,
  runSql,
  summarizeNights,
  openWaveform,
  listNotes,
  getNote,
  listNoteVersions,
  addNote,
  updateNote,
  saveFinding,
];

/**
 * Builds the MCP server for one request, with every tool bound to the request's author. A client
 * reads `instructions` when it connects. Pass undefined for a request that doesn't connect a client.
 */
export function buildServer(deps: ToolDeps, instructions: string | undefined): McpServer {
  const server = new McpServer(
    { name: "airway", version: pkg.version },
    instructions === undefined ? {} : { instructions },
  );

  for (const tool of TOOLS) {
    tool.register(server, deps);
  }

  return server;
}
