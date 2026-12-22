import { inMemoryTelemetry } from "@airway/testing/telemetry";
import { SpanStatusCode } from "@opentelemetry/api";
import { errAsync } from "neverthrow";
import { expect, it } from "vitest";
import { StatusService } from "../src/status.ts";
import { testCore } from "./support/core.ts";

const { spans } = inMemoryTelemetry();

it("marks readForAgent's span as failed when airway can't read the imported data", async () => {
  const status = new StatusService({ read: () => errAsync({ kind: "timeout" }) }, testCore());

  const { device } = await status.readForAgent(AbortSignal.timeout(1000));

  const [span] = spans.getFinishedSpans();
  expect(device).toEqual({ kind: "read_failed" });
  expect(span?.name).toBe("StatusService.readForAgent");
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.attributes["error.type"]).toBe("timeout");
});
