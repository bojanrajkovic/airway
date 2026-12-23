import { Channel } from "@airway/contract/author";
import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { expect, it } from "vitest";
import { createIdentifier } from "../../src/auth/identity.ts";
import { testCore } from "../support/core.ts";
import { MCP_HOST } from "../support/tokens.ts";

const { spans } = inMemoryTelemetry();

it("sets the requireAuthor span's status to error and its error.type to the failure's kind", async () => {
  const { config, logger, clock } = testCore();
  const identify = createIdentifier(
    // The request has no token, so the verifier never fetches the keys.
    { ...config, auth: { mode: "pomerium", mcpHost: MCP_HOST, jwksUrl: "http://127.0.0.1:9/" } },
    logger,
    clock,
  );

  expect(await identify(new Headers(), Channel.Web)).toEqual({ kind: "missing_identity" });

  const [span] = spans.getFinishedSpans();
  expect(span?.name).toBe("requireAuthor");
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.attributes["error.type"]).toBe("missing_identity");
});
