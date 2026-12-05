import type { Note } from "@airway/contract/api/procedures";
import { Channel, type Author } from "@airway/contract/author";
import type { SaveFinding } from "@airway/contract/notes/api";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { errAsync, okAsync } from "neverthrow";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { SQL_QUERY_MESSAGE, type FindingError } from "../../src/findings/findings-service.ts";
import { buildServer } from "../../src/mcp/server.ts";
import type { ToolServices } from "../../src/mcp/tool.ts";
import { ShortLink } from "../../src/mcp/tools/save-finding.ts";
import { call, connect, FAILING_SERVICES } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const CODE = "0123456789";
const ARGS = { short_link: `https://airway.example.test/s/${CODE}`, body: "Leak rose." };
// The tool reads only the ID and the nights of the note that the service returns.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const NOTE = {
  id: 12,
  firstNight: Temporal.PlainDate.from("2030-01-01"),
  lastNight: Temporal.PlainDate.from("2030-01-31"),
} as Note;

async function clientWith(save: ToolServices["findings"]["save"]): Promise<Client> {
  const notes = {
    ...FAILING_SERVICES.notes,
    link: (id: number) => `https://airway.example.test/notes/${String(id)}`,
  };
  const handler = createMcpHandler(() =>
    buildServer(
      {
        services: { ...FAILING_SERVICES, notes, findings: { save } },
        author: AGENT,
        logger: pino({ level: "silent" }),
      },
      "",
    ),
  );

  return await connect(handler.fetch);
}

describe("ShortLink", () => {
  it.each([
    ["a short link", `https://airway.example.test/s/${CODE}`],
    ["a bare code", CODE],
    ["a code with spaces around it", ` ${CODE}\n`],
  ])("returns the code of %s", (_name, link) => {
    expect(ShortLink.parse(link)).toBe(CODE);
  });

  it.each([
    ["an explorer link", "https://airway.example.test/explore?q=abc"],
    ["a code with a letter outside the alphabet", "012345678u"],
    ["an empty string", ""],
  ])("refuses %s", (_name, link) => {
    expect(ShortLink.safeParse(link).success).toBe(false);
  });
});

describe("save_finding", () => {
  it("saves the link's code as the agent's author and returns the finding", async () => {
    const saved: [SaveFinding, Author][] = [];
    const client = await clientWith((input, author) => {
      saved.push([input, author]);

      return okAsync({ note: NOTE, rowCount: 4, truncated: false });
    });

    const { text, isError } = await call(client, "save_finding", ARGS);

    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({
      id: 12,
      link: "https://airway.example.test/notes/12",
      first_night: "2030-01-01",
      last_night: "2030-01-31",
      row_count: 4,
      truncated: false,
    });
    expect(saved).toEqual([[{ shortCode: CODE, body: ARGS.body }, AGENT]]);
  });

  it("returns the first night as the last night of a one-night finding", async () => {
    const client = await clientWith(() =>
      okAsync({ note: { ...NOTE, lastNight: null }, rowCount: 1, truncated: false }),
    );

    const { text } = await call(client, "save_finding", ARGS);

    expect(JSON.parse(text)).toMatchObject({ first_night: "2030-01-01", last_night: "2030-01-01" });
  });

  it.each<[string, FindingError, string]>([
    ["a SQL short link", { kind: "invalid", message: SQL_QUERY_MESSAGE }, SQL_QUERY_MESSAGE],
    [
      "an unknown short link",
      { kind: "not_found" },
      "No query has that short link. Run the query with run_query and pass its short_link.",
    ],
    ["a query that Postgres rejects", { kind: "sql_error", message: "column gone" }, "column gone"],
  ])("returns an error for %s", async (_name, error, message) => {
    const client = await clientWith(() => errAsync(error));

    expect(await call(client, "save_finding", ARGS)).toEqual({ text: message, isError: true });
  });

  it.each([
    ["a value that has no short code", { short_link: "https://airway.example.test/explore" }],
    ["a body of spaces", { body: "   " }],
  ])("refuses %s before it calls the service", async (_name, fields) => {
    let calls = 0;
    const client = await clientWith(() => {
      calls += 1;

      return okAsync({ note: NOTE, rowCount: 0, truncated: false });
    });

    const { isError } = await call(client, "save_finding", { ...ARGS, ...fields });

    expect(isError).toBe(true);
    expect(calls).toBe(0);
  });
});
