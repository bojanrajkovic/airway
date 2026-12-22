import type { Note } from "@airway/contract/api/procedures";
import { Channel, type Author } from "@airway/contract/author";
import type { AddNote } from "@airway/contract/notes/inputs";
import { DatePrecision, NoteCategory } from "@airway/contract/notes/values";
import type { Client } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { buildServer } from "../../src/mcp/server.ts";
import type { NoteSaved } from "../../src/notes/notes-service.ts";
import type { ToolServices } from "../../src/mcp/tool.ts";
import { call, connect, FAILING_SERVICES } from "../support/mcp.ts";

const AGENT: Author = { email: "sam@example.test", name: "Sam Rivera", channel: Channel.Mcp };
// The tool reads only the ID of the note that the service returns.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const SAVED: NoteSaved = { kind: "saved", note: { id: 12 } as Note };
const ARGS = {
  first_night: "2030-01-15",
  category: "equipment",
  body: "Switched to a nasal mask.",
};

async function clientWith(add: ToolServices["notes"]["add"]): Promise<Client> {
  const notes = {
    ...FAILING_SERVICES.notes,
    add,
    link: (id: number) => `https://airway.example.test/notes/${String(id)}`,
  };
  const handler = createMcpHandler(() =>
    buildServer(
      {
        services: { ...FAILING_SERVICES, notes },
        author: AGENT,
        logger: pino({ level: "silent" }),
      },
      "",
    ),
  );

  return await connect(handler.fetch);
}

describe("add_note", () => {
  it("adds the note as the agent's author and returns its ID and link", async () => {
    const added: [AddNote, Author][] = [];
    const client = await clientWith(async (input, author) => {
      added.push([input, author]);

      return await Promise.resolve(SAVED);
    });

    const { text, isError } = await call(client, "add_note", {
      ...ARGS,
      last_night: "2030-01-16",
      date_precision: "day",
      starts_at: "2030-01-15T22:30:00-05:00",
      ends_at: "2030-01-16T03:45:00Z",
    });

    expect(isError).toBe(false);
    expect(JSON.parse(text)).toEqual({ id: 12, link: "https://airway.example.test/notes/12" });
    expect(added).toEqual([
      [
        {
          firstNight: Temporal.PlainDate.from("2030-01-15"),
          lastNight: Temporal.PlainDate.from("2030-01-16"),
          datePrecision: DatePrecision.Day,
          startsAt: Temporal.Instant.from("2030-01-16T03:30:00Z"),
          endsAt: Temporal.Instant.from("2030-01-16T03:45:00Z"),
          category: NoteCategory.Equipment,
          body: ARGS.body,
        },
        AGENT,
      ],
    ]);
  });

  it("sends only the fields that the call has", async () => {
    const added: AddNote[] = [];
    const client = await clientWith(async (input) => {
      added.push(input);

      return await Promise.resolve(SAVED);
    });

    await call(client, "add_note", ARGS);

    expect(added).toEqual([
      {
        firstNight: Temporal.PlainDate.from("2030-01-15"),
        category: NoteCategory.Equipment,
        body: ARGS.body,
      },
    ]);
  });

  it("returns the service's message as invalid input", async () => {
    const message = "The time range must fall inside the note's nights.";
    const client = await clientWith(
      async () =>
        await Promise.resolve({ kind: "invalid", reason: "time_range_outside_nights", message }),
    );

    expect(await call(client, "add_note", ARGS)).toEqual({ text: message, isError: true });
  });

  it.each([
    ["the finding category", { category: "finding" }],
    ["a body of spaces", { body: "   " }],
    ["a time without an offset", { starts_at: "2030-01-15T22:30:00" }],
  ])("refuses %s before it calls the service", async (_name, fields) => {
    let calls = 0;
    const client = await clientWith(async () => {
      calls += 1;

      return await Promise.resolve(SAVED);
    });

    const { isError } = await call(client, "add_note", { ...ARGS, ...fields });

    expect(isError).toBe(true);
    expect(calls).toBe(0);
  });
});
