import { agentResult } from "@airway/contract/api/agent";
import { SummaryStep, type RangeSummary, type SummaryRange } from "@airway/contract/api/summary";
import { Channel, type Author } from "@airway/contract/author";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { buildServer } from "../../src/mcp/server.ts";
import type { Imported } from "../../src/query/imported-data-service.ts";
import { call, connect, mcpServices } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const date = (text: string): Temporal.PlainDate => Temporal.PlainDate.from(text);
const IMPORTED: Imported = {
  deviceModel: "AirSense 11",
  nights: { from: date("2030-01-10"), to: date("2030-02-20") },
  derivedVersion: 1,
};
const LINK = "https://airway.example.test/trends/week/2030-01-07/2030-01-13";

const summaryOf = (range: SummaryRange): RangeSummary => ({
  ...range,
  link: LINK,
  buckets: [
    {
      start: date("2030-01-07"),
      nights: 7,
      usedNights: 4,
      summarizedNights: 4,
      detailedNights: 4,
      values: {
        usage: 420,
        ahi: 1.4,
        adjusted_ahi: 1.2,
        oai: 0.5,
        cai: 0.2,
        hi: 0.7,
        leak_p95: 12,
        mask_pressure_p95: 9,
        leak_max: 30,
      },
      samplePercentiles:
        range.step === SummaryStep.Night
          ? null
          : { leak: { p50: 3, p95: 18 }, mask_pressure: { p50: 8, p95: 10 } },
    },
  ],
});

/** Connects a client to a server whose summary service records each range and returns one bucket. */
async function clientWith(ranges: SummaryRange[], imported = IMPORTED): Promise<Client> {
  const services = mcpServices();
  vi.spyOn(services.imported, "read").mockResolvedValue({ kind: "ran", result: imported });
  vi.spyOn(services.summary, "summarizeRange").mockImplementation(async (range) => {
    ranges.push(range);

    return await Promise.resolve({ kind: "ran", result: summaryOf(range) });
  });
  const handler = createMcpHandler(() =>
    buildServer(
      {
        services,
        author: AGENT,
        logger: pino({ level: "silent" }),
      },
      "",
    ),
  );

  return await connect(handler.fetch);
}

const WEEK = { from: "2030-01-07", to: "2030-01-13", step: "week" };

describe("summarize_nights", () => {
  it("returns the default metrics and the trends link when the call omits `metrics`", async () => {
    const ranges: SummaryRange[] = [];
    const client = await clientWith(ranges);

    const { text, isError } = await call(client, "summarize_nights", WEEK);

    expect(isError).toBe(false);
    expect(agentResult.parse(JSON.parse(text))).toEqual({
      columns: [
        "start",
        "nights",
        "used_nights",
        "summarized_nights",
        "detailed_nights",
        "usage (min.)",
        "ahi",
        "adjusted_ahi",
        "oai",
        "cai",
        "uai",
        "hi",
        "leak_p95 (L/min)",
        "mask_pressure_p95 (cmH₂O)",
      ],
      rows: [["2030-01-07", 7, 4, 4, 4, 420, 1.4, 1.2, 0.5, 0.2, null, 0.7, 12, 9]],
      link: LINK,
      truncated: false,
    });
    expect(
      ranges.map(({ from, to, step }) => `${from.toString()} ${to.toString()} ${step}`),
    ).toEqual(["2030-01-07 2030-01-13 week"]);
  });

  it("returns only the metrics that the call lists, including sample percentiles", async () => {
    const client = await clientWith([]);

    const { text } = await call(client, "summarize_nights", {
      ...WEEK,
      metrics: ["leak_max", "leak_samples_p95"],
    });

    expect(agentResult.parse(JSON.parse(text))).toMatchObject({
      columns: [
        "start",
        "nights",
        "used_nights",
        "summarized_nights",
        "detailed_nights",
        "leak_max (L/min)",
        "leak_samples_p95 (L/min)",
      ],
      rows: [["2030-01-07", 7, 4, 4, 4, 30, 18]],
    });
  });

  it("rejects a sample percentile with step night and lists the machine's percentiles", async () => {
    const ranges: SummaryRange[] = [];
    const client = await clientWith(ranges);

    const { text, isError } = await call(client, "summarize_nights", {
      ...WEEK,
      step: "night",
      metrics: ["ahi", "leak_samples_p95"],
    });

    expect(isError).toBe(true);
    expect(text).toContain("leak_samples_p95 need step week or month");
    expect(text).toContain("leak_p95");
    expect(ranges).toEqual([]);
  });

  it("rejects a range that ends before it starts", async () => {
    const client = await clientWith([]);

    const { text, isError } = await call(client, "summarize_nights", { ...WEEK, to: "2030-01-01" });

    expect(isError).toBe(true);
    expect(text).toContain("`from` must be on or before `to`");
  });

  it("lists the valid metric names when a call includes an unknown metric", async () => {
    const client = await clientWith([]);

    const { text, isError } = await call(client, "summarize_nights", {
      ...WEEK,
      metrics: ["leek"],
    });

    expect(isError).toBe(true);
    expect(text).toContain("leak_p95");
  });

  it("returns the first and last imported night when the range has none of them", async () => {
    const ranges: SummaryRange[] = [];
    const client = await clientWith(ranges);

    const { text, isError } = await call(client, "summarize_nights", {
      from: "2029-01-01",
      to: "2029-01-31",
      step: "month",
    });

    expect(isError).toBe(true);
    expect(text).toBe(
      "No night from 2029-01-01 to 2029-01-31 has data. The imported nights run from 2030-01-10 to 2030-02-20.",
    );
    expect(ranges).toEqual([]);
  });

  it("returns a `not_found` message before the first import", async () => {
    const client = await clientWith([], { deviceModel: null, nights: null, derivedVersion: null });

    const { text, isError } = await call(client, "summarize_nights", WEEK);

    expect({ text, isError }).toEqual({ text: "No data has been imported yet.", isError: true });
  });

  it("summarizes a range that only partly overlaps the imported nights", async () => {
    const ranges: SummaryRange[] = [];
    const client = await clientWith(ranges);

    // The imported nights start on the 10th, inside this week.
    const { isError } = await call(client, "summarize_nights", WEEK);

    expect(isError).toBe(false);
    expect(ranges).toHaveLength(1);
  });
});
