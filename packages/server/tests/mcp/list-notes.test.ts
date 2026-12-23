import { agentResult } from "@airway/contract/api/agent";
import type { Note } from "@airway/contract/api/procedures";
import { Channel, type Author } from "@airway/contract/author";
import type { ListNotes } from "@airway/contract/notes/inputs";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { ConnectionFailed } from "../../src/db/query.ts";
import { buildServer } from "../../src/mcp/server.ts";
import type { NotesService } from "../../src/notes/notes-service.ts";
import { BODY_LIMIT, toNotesTable } from "../../src/mcp/tools/list-notes.ts";
import { call, connect, mcpServices } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
const NOTE: Note = {
  id: 7,
  firstNight: Temporal.PlainDate.from("2030-01-25"),
  lastNight: null,
  datePrecision: DatePrecision.Day,
  startsAt: Temporal.Instant.from("2030-01-26T03:00:00Z"),
  endsAt: Temporal.Instant.from("2030-01-26T04:00:00Z"),
  category: NoteCategory.Equipment,
  body: "Switched to the nasal mask.",
  authorEmail: "sam@example.test",
  authorName: "Sam Rivera",
  authorChannel: Channel.Web,
  createdAt: Temporal.Instant.from("2030-01-26T14:00:00Z"),
  updatedAt: null,
  updatedByEmail: null,
  updatedByName: null,
  deletedAt: null,
};

async function clientWith(list: NotesService["list"]): Promise<Client> {
  const services = mcpServices();
  vi.spyOn(services.notes, "list").mockImplementation(list);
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

describe("toNotesTable", () => {
  it("returns one row per note with the author's label and the body's length", () => {
    const agentNote = { ...NOTE, id: 8, authorChannel: Channel.Mcp };

    expect(toNotesTable([NOTE, agentNote]).rows).toEqual([
      [
        7,
        NOTE.firstNight,
        null,
        "day",
        NOTE.startsAt,
        NOTE.endsAt,
        "equipment",
        "Sam",
        "Switched to the nasal mask.",
        27,
      ],
      [
        8,
        NOTE.firstNight,
        null,
        "day",
        NOTE.startsAt,
        NOTE.endsAt,
        "equipment",
        "Agent for Sam",
        NOTE.body,
        27,
      ],
    ]);
  });

  it("cuts a long body to the limit and reports its full length", () => {
    // An emoji is two UTF-16 code units and one character.
    const body = "😴".repeat(BODY_LIMIT + 5);

    const [row = []] = toNotesTable([{ ...NOTE, body }]).rows;

    expect(row.at(-2)).toBe(`${"😴".repeat(BODY_LIMIT)}…`);
    expect(row.at(-1)).toBe(BODY_LIMIT + 5);
  });

  it("returns a body of exactly the limit without cutting it", () => {
    const body = "a".repeat(BODY_LIMIT);

    const [row = []] = toNotesTable([{ ...NOTE, body }]).rows;

    expect(row.at(-2)).toBe(body);
  });
});

describe("list_notes", () => {
  it("passes the range and category to the service and returns the notes as a table", async () => {
    const filters: ListNotes[] = [];
    const client = await clientWith(async (filter) => {
      filters.push(filter);

      return await Promise.resolve([NOTE]);
    });

    const { text, isError } = await call(client, "list_notes", {
      from: "2030-01-01",
      to: "2030-01-31",
      category: "equipment",
    });

    expect(isError).toBe(false);
    expect(filters).toEqual([
      {
        from: Temporal.PlainDate.from("2030-01-01"),
        to: Temporal.PlainDate.from("2030-01-31"),
        category: NoteCategory.Equipment,
      },
    ]);
    expect(agentResult.parse(JSON.parse(text))).toMatchObject({
      rows: [
        [
          7,
          "2030-01-25",
          null,
          "day",
          "2030-01-26T03:00:00Z",
          "2030-01-26T04:00:00Z",
          "equipment",
          "Sam",
          "Switched to the nasal mask.",
          27,
        ],
      ],
      truncated: false,
    });
  });

  it("lists every note when the call has no arguments", async () => {
    const filters: ListNotes[] = [];
    const client = await clientWith(async (filter) => {
      filters.push(filter);

      return await Promise.resolve([]);
    });

    await call(client, "list_notes", {});

    expect(filters).toEqual([{}]);
  });

  it("fits many long notes in the result and marks it truncated", async () => {
    const long = { ...NOTE, body: "a".repeat(BODY_LIMIT * 3) };
    const client = await clientWith(
      async () => await Promise.resolve(Array.from({ length: 40 }, () => long)),
    );

    const result = agentResult.parse(JSON.parse((await call(client, "list_notes", {})).text));

    expect(result.truncated).toBe(true);
    expect(result.rows.length).toBeGreaterThanOrEqual(10);
  });

  it("returns internal_error when the notes service is unavailable", async () => {
    const client = await clientWith(
      async () => await Promise.reject(new ConnectionFailed("connect_failed", {})),
    );

    const { text, isError } = await call(client, "list_notes", {});

    expect(isError).toBe(true);
    expect(text).toContain("Try again later");
  });
});
