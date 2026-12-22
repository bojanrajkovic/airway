import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { pino } from "pino";
import { beforeEach, expect, it } from "vitest";
import { ConnectionFailed } from "../src/db/query.ts";
import { StatusService } from "../src/status.ts";
import { testCore } from "./support/core.ts";

const { spans } = inMemoryTelemetry();

beforeEach(() => {
  spans.reset();
});

it("marks readForAgent's span as failed when the read returns a RunRefused", async () => {
  const status = new StatusService(
    { read: async () => await Promise.resolve({ kind: "timeout" }) },
    testCore(),
  );

  const { device } = await status.readForAgent(AbortSignal.timeout(1000));

  const [span] = spans.getFinishedSpans();
  expect(device).toEqual({ kind: "read_failed" });
  expect(span?.name).toBe("StatusService.readForAgent");
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.attributes["error.type"]).toBe("timeout");
});

it("logs a thrown read error once, marks readForAgent's span as failed, and returns read_failed", async () => {
  const lines: unknown[] = [];
  const logger = pino({ level: "info" }, { write: (line) => lines.push(JSON.parse(line)) });
  const status = new StatusService(
    {
      read: async () =>
        await Promise.reject(new ConnectionFailed("connect_failed", { cause: new Error("down") })),
    },
    testCore({ logger }),
  );

  const { device } = await status.readForAgent(AbortSignal.timeout(1000));

  const [span] = spans.getFinishedSpans();
  expect(device).toEqual({ kind: "read_failed" });
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.attributes["error.type"]).toBe("unavailable");
  expect(lines).toMatchObject([{ module: "StatusService", msg: "imported data not read" }]);
});
