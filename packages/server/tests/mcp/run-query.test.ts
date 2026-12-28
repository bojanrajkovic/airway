import { agentResult } from "@airway/contract/api/agent";
import type { RunLinks } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import { Channel, type Author } from "@airway/contract/author";
import { parseSpec, querySpec, type QuerySpec } from "@airway/contract/query/spec";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { buildServer } from "../../src/mcp/server.ts";
import { runQuery } from "../../src/mcp/tools/run-query.ts";
import { call, connect, mcpServices } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const RESULT: QueryResult & RunLinks = {
  columns: [
    { key: "b0", label: "type", kind: "enum" },
    { key: "c0", label: "COUNT", kind: "integer" },
  ],
  nights: {
    from: Temporal.PlainDate.from("2030-01-02"),
    to: Temporal.PlainDate.from("2030-01-31"),
  },
  groups: [
    { rank: 1, breakdowns: ["hypopnea"], totals: [7] },
    { rank: 2, breakdowns: ["obstructive"], totals: [3] },
  ],
  totals: [10],
  truncated: false,
  link: "https://airway.example.test/explore?q=abc",
  shortLink: "https://airway.example.test/s/abcdefghij",
};

type Ran = { spec: QuerySpec; author: Author };

/** Connects a client to a server whose `runSpec` records its arguments and returns `RESULT`. */
async function clientWith(ran: Ran[]): Promise<Client> {
  const services = mcpServices();
  vi.spyOn(services.runs, "runSpec").mockImplementation(async (spec, author) => {
    ran.push({ spec, author });

    return await Promise.resolve({ kind: "ran", result: RESULT });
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

describe("run_query", () => {
  it("runs the parsed spec as the agent and returns the table with both links", async () => {
    const ran: Ran[] = [];
    const client = await clientWith(ran);

    const { text, isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { last: 30 },
      breakdowns: ["type"],
    });

    expect(isError).toBe(false);
    expect(agentResult.parse(JSON.parse(text))).toEqual({
      columns: ["type", "COUNT"],
      rows: [
        ["hypopnea", 7],
        ["obstructive", 3],
      ],
      totals: { COUNT: 10 },
      link: RESULT.link,
      short_link: RESULT.shortLink,
      truncated: false,
    });
    expect(ran).toEqual([
      {
        spec: querySpec.parse({
          v: 2,
          dataset: "events",
          nights: { last: 30 },
          breakdowns: ["type"],
        }),
        author: AGENT,
      },
    ]);
  });

  it("names the field and lists the dataset's columns when a column doesn't exist", async () => {
    const ran: Ran[] = [];
    const client = await clientWith(ran);

    const { text, isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { last: 30 },
      breakdowns: ["kind"],
    });

    expect(isError).toBe(true);
    expect(text).toMatch(/^breakdowns\[0\]: /v);
    expect(text).toContain('"type"');
    expect(text).toContain('"hour_of_night"');
    expect(ran).toEqual([]);
  });

  it("names the column of a filter whose column doesn't exist", async () => {
    const client = await clientWith([]);

    const { text, isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { last: 30 },
      where: { column: "kind", op: "=", value: "hypopnea" },
    });

    expect(isError).toBe(true);
    expect(text).toMatch(/^where\.column: /v);
    expect(text).toContain("'type'");
  });

  it("names a wrong operator inside a group and lists the valid ones", async () => {
    const client = await clientWith([]);

    const { text, isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { last: 30 },
      where: { and: [{ column: "type", op: "==", value: "hypopnea" }] },
    });

    expect(isError).toBe(true);
    expect(text).toMatch(/^where\.and\[0\]\.op: /v);
    expect(text).toContain("'not-in'");
  });

  it("runs a query with nested groups", async () => {
    const ran: Ran[] = [];
    const client = await clientWith(ran);
    const where = {
      and: [
        { column: "type", op: "=", value: "obstructive_apnea" },
        {
          or: [
            { column: "duration", op: ">=", value: 20 },
            {
              and: [
                { column: "hour_of_night", op: "<", value: 4 },
                { column: "session", op: "in", value: [1, 2] },
              ],
            },
          ],
        },
      ],
    };

    const { isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { last: 30 },
      where,
    });

    expect(isError).toBe(false);
    expect(ran[0]?.spec.where).toEqual(where);
  });

  it("returns an error that includes `filters` when a call passes that argument", async () => {
    const ran: Ran[] = [];
    const client = await clientWith(ran);

    const { text, isError } = await call(client, "run_query", {
      dataset: "events",
      nights: { last: 30 },
      filters: [{ column: "type", op: "=", value: "hypopnea" }],
    });

    expect(isError).toBe(true);
    expect(text).toContain("filters");
    expect(ran).toEqual([]);
  });

  it("publishes an input schema of under 4,000 characters", async () => {
    const client = await clientWith([]);

    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "run_query");

    expect(JSON.stringify(tool?.inputSchema).length).toBeLessThan(4000);
  });

  it("describes only valid queries in its examples", () => {
    const examples = runQuery.spec.description
      .split("\n")
      .flatMap((line) => /(?<json>\{"dataset".*\})$/v.exec(line)?.groups?.["json"] ?? []);

    expect(examples).toHaveLength(3);
    for (const example of examples) {
      const args = runQuery.spec.input.parse(JSON.parse(example));

      expect(parseSpec({ v: 2, ...args }).kind).toBe("parsed");
    }
  });
});
