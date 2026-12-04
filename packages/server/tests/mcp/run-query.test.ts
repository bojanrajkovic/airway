import { agentResult } from "@airway/contract/api/agent";
import type { RunLinks } from "@airway/contract/api/procedures";
import type { QueryResult } from "@airway/contract/api/query";
import { Channel, type Author } from "@airway/contract/author";
import { parseSpec, type QuerySpec } from "@airway/contract/query/spec";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { errAsync, okAsync } from "neverthrow";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { buildServer } from "../../src/mcp/server.ts";
import { runQuery } from "../../src/mcp/tools/run-query.ts";
import { call, connect } from "../support/mcp.ts";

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
  truncated: false,
  link: "https://airway.example.test/explore?q=abc",
  shortLink: "https://airway.example.test/s/abcdefghij",
};

type Ran = { spec: QuerySpec; author: Author };

/** Connects a client to a server whose `runSpec` records its arguments and returns `RESULT`. */
async function clientWith(ran: Ran[]): Promise<Client> {
  const handler = createMcpHandler(() =>
    buildServer(
      {
        services: {
          runs: {
            runSql: () => errAsync({ kind: "cancelled" }),
            runSpec: (spec, author) => {
              ran.push({ spec, author });

              return okAsync(RESULT);
            },
          },
          imported: { read: () => errAsync({ kind: "cancelled" }) },
        },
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
      link: RESULT.link,
      short_link: RESULT.shortLink,
      truncated: false,
    });
    expect(ran).toEqual([
      {
        spec: parseSpec({
          v: 1,
          dataset: "events",
          nights: { last: 30 },
          breakdowns: ["type"],
        })._unsafeUnwrap(),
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
      filters: [{ column: "kind", op: "=", value: "hypopnea" }],
    });

    expect(isError).toBe(true);
    expect(text).toMatch(/^filters\[0\]\.column: /v);
    expect(text).toContain("'type'");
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

      expect(parseSpec({ v: 1, ...args }).isOk()).toBe(true);
    }
  });
});
