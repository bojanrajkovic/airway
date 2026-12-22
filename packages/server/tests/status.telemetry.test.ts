import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { pino } from "pino";
import { beforeEach, expect, it } from "vitest";
import { ConnectionFailed } from "../src/db/query.ts";
import type { RunRefused } from "../src/db/run.ts";
import { StatusService } from "../src/status.ts";
import { testCore } from "./support/core.ts";

const { spans } = inMemoryTelemetry();

/**
 * Simulates a read from a database that never responds. Resolves to `cancelled` when `signal` aborts.
 */
const untilAborted = async (signal: AbortSignal): Promise<RunRefused> =>
  await new Promise((resolve) => {
    signal.addEventListener("abort", () => {
      resolve({ kind: "cancelled" });
    });
  });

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

it("ends a read that takes longer than the limit, and records a timeout instead of a cancellation", async () => {
  const status = new StatusService(
    { read: untilAborted },
    testCore(),
    Temporal.Duration.from({ milliseconds: 1 }),
  );

  const { device } = await status.readForAgent(new AbortController().signal);

  const [span] = spans.getFinishedSpans();
  expect(device).toEqual({ kind: "read_failed" });
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.attributes["error.type"]).toBe("timeout");
});

it("records a cancellation when the client disconnects during the read", async () => {
  const status = new StatusService({ read: untilAborted }, testCore());
  const client = new AbortController();

  const reading = status.readForAgent(client.signal);
  client.abort();
  const { device } = await reading;

  const [span] = spans.getFinishedSpans();
  expect(device).toEqual({ kind: "read_failed" });
  expect(span?.attributes["error.type"]).toBe("cancelled");
});
