// Defines an MCP tool and wraps each call in a span, a duration metric, and a log line.
// docs/mcp.md (Tools) describes a tool call.
import type { Author } from "@airway/contract/author";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { SpanStatusCode } from "@opentelemetry/api";
import { Err, Ok, type ResultAsync } from "neverthrow";
import type { z } from "zod";
import {
  ATTR_ERROR_TYPE,
  ATTR_GEN_AI_OPERATION_NAME,
  ATTR_GEN_AI_TOOL_NAME,
  ATTR_MCP_METHOD_NAME,
} from "../attributes.ts";
import { errorKind } from "../db/query.ts";
import type { FindingsService } from "../findings/findings-service.ts";
import type { RunService } from "../history/run-service.ts";
import type { Logger } from "../logger.ts";
import { HistogramMetric } from "../metrics.ts";
import type { NotesService } from "../notes/notes-service.ts";
import type { ImportedDataService } from "../query/imported-data-service.ts";
import { inSpanAsync } from "../telemetry.ts";
import type { SummaryService } from "../trends/summary-service.ts";
import type { WaveformService } from "../waveform/waveform-service.ts";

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

/** Lists the service methods that the tools call. */
export type ToolServices = {
  runs: Pick<RunService, "runSql" | "runSpec">;
  imported: Pick<ImportedDataService, "read">;
  summary: Pick<SummaryService, "range">;
  waveform: Pick<WaveformService, "open">;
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

const callDuration = new HistogramMetric<{
  [ATTR_MCP_METHOD_NAME]: typeof METHOD;
  [ATTR_GEN_AI_TOOL_NAME]: string;
  [ATTR_ERROR_TYPE]?: string;
}>({
  meter: "airway/mcp",
  name: "mcp.server.operation.duration",
  description: "How long each MCP tool call took, by tool and error type.",
  unit: "s",
});

/**
 * Defines a tool from its spec and its handler. The handler returns the text for the agent, or a
 * `ToolError` whose message the agent reads instead.
 *
 * `register` wraps the handler. Each call runs in a span named `tools/call <name>`, records its
 * duration, and logs one line with its outcome. When the handler throws, the wrapper logs the
 * error, sets `error.type` on the span and the duration to the name that `errorKind` returns, and
 * returns `internal_error`. The span and the log omit arguments and results, because those contain
 * queries and data.
 */
export function defineTool<Input extends z.ZodType<object>>(
  spec: ToolSpec<Input>,
  handler: (
    args: z.infer<Input>,
    call: ToolCall,
  ) => ResultAsync<string, ToolError> | Promise<string | ToolError>,
): Tool {
  return {
    spec,
    register(server, { services, author, logger }) {
      const log = logger.child({ module: "mcp", tool: spec.name });
      const attributes = {
        [ATTR_MCP_METHOD_NAME]: METHOD,
        [ATTR_GEN_AI_TOOL_NAME]: spec.name,
      } as const;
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

          const finish = (
            answer: string | ToolError,
            errorType: string | undefined = typeof answer === "string" ? undefined : answer.kind,
          ): CallToolResult => {
            const failed = errorType === undefined ? {} : { [ATTR_ERROR_TYPE]: errorType };
            const seconds = (performance.now() - started) / 1000;
            const [outcome, text] =
              typeof answer === "string" ? ["ok", answer] : [answer.kind, answer.message];

            callDuration.record(seconds, { ...attributes, ...failed });
            log.info({ outcome, seconds }, "tool call finished");

            return { content: [{ type: "text", text }], isError: typeof answer !== "string" };
          };

          try {
            const answer = await inSpanAsync(`${METHOD} ${spec.name}`, async (span) => {
              span.setAttributes({ ...attributes, [ATTR_GEN_AI_OPERATION_NAME]: "execute_tool" });

              // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the SDK parsed args with spec.input
              const parsed = args as z.infer<Input>;
              const returned = await handler(parsed, { services, author, signal: mcpReq.signal });
              const settled =
                returned instanceof Ok || returned instanceof Err
                  ? returned.match<string | ToolError>(
                      (text) => text,
                      (error) => error,
                    )
                  : returned;

              if (typeof settled !== "string") {
                span.setStatus({ code: SpanStatusCode.ERROR });
                span.setAttribute(ATTR_ERROR_TYPE, settled.kind);
              }

              return settled;
            });

            return finish(answer);
          } catch (error) {
            log.error({ err: error }, "tool threw");

            return finish(INTERNAL_ERROR, errorKind(error));
          }
        },
      );
    },
  };
}
