// Defines an MCP tool and wraps each call in a span, a duration metric, and a log line.
// docs/mcp.md (Tools) describes a tool call.
import type { Author, Channel } from "@airway/contract/author";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { metrics, type Histogram } from "@opentelemetry/api";
import { ResultAsync } from "neverthrow";
import type { z } from "zod";
import type { FindingsService } from "../findings/findings-service.ts";
import type { Runs } from "../history/runs.ts";
import type { Logger } from "../logger.ts";
import type { NotesService } from "../notes/notes-service.ts";
import type { ImportedData } from "../query/imported.ts";
import { inSpanAsync } from "../telemetry.ts";
import type { SummaryService } from "../trends/summary-service.ts";
import type { WaveformService } from "../waveform/waveform-service.ts";
import {
  ATTR_ERROR_TYPE,
  ATTR_GEN_AI_OPERATION_NAME,
  ATTR_GEN_AI_TOOL_NAME,
  ATTR_MCP_METHOD_NAME,
} from "../attributes.ts";

/**
 * Tells the agent why a call failed. `invalid_input` means the arguments broke a rule that the
 * tool checks itself. `not_found` means airway has no data for the range or item in the call. `query_error`
 * means the statement failed, timed out, or was cancelled, and the agent can correct it and send
 * it again. `internal_error` means airway failed.
 */
export type ToolError = {
  kind: "invalid_input" | "not_found" | "query_error" | "internal_error";
  message: string;
};

/** Returned when a call fails on airway's side. The log has the cause. */
export const INTERNAL_ERROR: ToolError = {
  kind: "internal_error",
  message: "airway couldn't complete the call. Try again later.",
};

/** Holds the services that tools call. */
export type ToolServices = {
  runs: Pick<Runs, "runSql" | "runSpec">;
  imported: Record<Channel, Pick<ImportedData, "read">>;
  summary: Record<Channel, Pick<SummaryService, "range">>;
  waveform: Record<Channel, Pick<WaveformService, "open">>;
  notes: Pick<NotesService, "list" | "add" | "link">;
  findings: Pick<FindingsService, "save">;
};

/** Holds the services, author, and logger that `register` binds to a tool for one request. */
export type ToolDeps = { services: ToolServices; author: Author; logger: Logger };

/** Describes a tool to the agent. `tools/list` returns these fields. */
export type ToolSpec<Input extends z.ZodType<object>> = {
  name: string;
  title: string;
  description: string;
  input: Input;
  /**
   * `access` is `read` for a tool that only reads and `write` for a tool that also writes.
   * `tools/list` returns it as hints.
   */
  access: "read" | "write";
};

/** Holds the context a handler receives for one call. `signal` aborts when the client cancels the call. */
export type ToolCall = Pick<ToolDeps, "services" | "author"> & { signal: AbortSignal };

export type Tool = {
  spec: ToolSpec<z.ZodType<object>>;
  /** Adds the tool to `server`, bound to one request's services and author. */
  register: (server: McpServer, deps: ToolDeps) => void;
};

// A read returns the same data until the next import. A write adds a record on every call and
// never removes one. Every tool works on airway's own data, so `openWorldHint` is false.
const HINTS = {
  read: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  write: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};

const METHOD = "tools/call";

// The histogram is created on first use, because a histogram created before the SDK starts never records.
let callDuration: Histogram | undefined = undefined;

function recordDuration(seconds: number, attributes: Record<string, string>): void {
  callDuration ??= metrics.getMeter("airway/mcp").createHistogram("mcp.server.operation.duration", {
    description: "How long each MCP tool call took, by tool and error type.",
    unit: "s",
  });
  callDuration.record(seconds, attributes);
}

/**
 * Defines a tool from its spec and its handler. The handler returns the text for the agent, or a
 * `ToolError` whose message the agent reads instead.
 *
 * `register` wraps the handler. Each call runs in a span named `tools/call <name>`, records its
 * duration, and logs one line with its outcome. A handler that throws is a bug, so the wrapper logs
 * the exception and returns `internal_error`. The span and the log omit arguments and results,
 * because those contain queries and data.
 */
export function defineTool<Input extends z.ZodType<object>>(
  spec: ToolSpec<Input>,
  handler: (args: z.infer<Input>, call: ToolCall) => ResultAsync<string, ToolError>,
): Tool {
  return {
    spec,
    register(server, { services, author, logger }) {
      const log = logger.child({ module: "mcp", tool: spec.name });
      const attributes = { [ATTR_MCP_METHOD_NAME]: METHOD, [ATTR_GEN_AI_TOOL_NAME]: spec.name };
      // With the generic `Input`, TypeScript can't resolve the type of the callback's arguments.
      const inputSchema: z.ZodType<object> = spec.input;

      server.registerTool(
        spec.name,
        {
          title: spec.title,
          description: spec.description,
          inputSchema,
          annotations: HINTS[spec.access],
        },
        async (args, { mcpReq }) => {
          const started = performance.now();

          const finish = (text: string, errorType?: ToolError["kind"]): CallToolResult => {
            const failed = errorType === undefined ? {} : { [ATTR_ERROR_TYPE]: errorType };
            const seconds = (performance.now() - started) / 1000;

            recordDuration(seconds, { ...attributes, ...failed });
            log.info({ outcome: errorType ?? "ok", seconds }, "tool call finished");

            return { content: [{ type: "text", text }], isError: errorType !== undefined };
          };

          const call = inSpanAsync(`${METHOD} ${spec.name}`, (span) => {
            span.setAttributes({ ...attributes, [ATTR_GEN_AI_OPERATION_NAME]: "execute_tool" });

            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the SDK parsed args with spec.input
            return handler(args as z.infer<Input>, { services, author, signal: mcpReq.signal });
          });

          return await ResultAsync.fromPromise(call, (cause) => {
            log.error({ err: cause }, "tool threw");

            return INTERNAL_ERROR;
          })
            .andThen((result) => result)
            .match(finish, (error) => finish(error.message, error.kind));
        },
      );
    },
  };
}
